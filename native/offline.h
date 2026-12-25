    // A single durable request per checkout, scoped to the authenticated business
    // and operator. Never write session cookies, payment credentials or QR keys.
    bool disconnected=false;
    QSet<QString> rejected;
    QDir outbox() const {
#ifdef BM_INTEGRATION_TEST
        auto here=QDir::currentPath();
#else
        auto here=QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation);
#endif
        return QDir(here+"/outbox/"+hashOf(profile.toUtf8()));
    }
    QStringList pendingSales() const {
        return outbox().entryList({"*.json","sale-*.bm"},QDir::Files|QDir::NoSymLinks,QDir::Name);
    }
#include "journal.h"
    QStringList pendingEdits() const {
        return outbox().entryList({"edit-*.bm"},QDir::Files|QDir::NoSymLinks,QDir::Name);
    }
    void dispatchEdit(QString name,Obj request,QString title,bool replay){
        auto path=text(request,"path");
        if(path!="/studio/bills"&&path!="/action/putAway")return;
        auto queued=[=]{feedback="Saved on device · Pending sync · "+text(request,"id").left(8);showPage(page);};
        if(disconnected){queued();return;}
        api(path,path=="/studio/bills"?request["input"].toObject():request,[=](QJsonValue result){
            if(!outbox().remove(name))rejected.insert(name);
            feedback=title+" "+result["reference"].toString();
            if(!replay&&path=="/studio/bills")showPage(page);else sync();
        },replay,[=](int status,QString error){
            if(status>=400 && status<500 && status!=408 && status!=429){
                if(replay)rejected.insert(name);else outbox().remove(name);
                notice(error);return;
            }
            disconnected=true;
            if(!replay)queued();else notice("Pending synchronization · "+error);
        });
    }
    void sendEdit(QString path,Obj input,QString id,QString title){
        Obj request{{"actor",str("actor")},{"tenant",str("tenant")},{"id",id},{"input",input},{"path",path}};
        auto name="edit-"+QString::number(QDateTime::currentMSecsSinceEpoch())+"-"+id+".bm";
        if(!saveRequest(name,request)){notice("Unable to save locally. Check storage and workspace access.");return;}
        dispatchEdit(name,request,title,false);
    }
    void clearSale(){
        cart={};coupon.clear();mobile.clear();customerId.clear();
    }
    void replaySale(){
        if(waiting||profile.isEmpty()||!screens().contains("sale"))return;
        auto queue=pendingSales();
        queue.removeIf([this](const QString &file){return rejected.contains(file);});
        if(queue.isEmpty())return;
        const auto name=queue.first();
        auto request=readRequest(name);
        if(request.isEmpty()){notice("Unable to read a pending checkout. Check the local queue.");return;}
        api("/action/sale",request,[=](QJsonValue answer){
            if(!outbox().remove(name)){rejected.insert(name);notice("Synced. Unable to remove the local copy.");return;}
            feedback="Sale synchronized. "+answer["reference"].toString();
            sync();
        },false,[=](int status,QString error){
            if(status>=400 && status<500 && status!=408 && status!=429)rejected.insert(name);
            notice("Pending sale "+request["id"].toString().left(8)+" · "+error+" Retry with Refresh.");
        });
    }
    // Same positive-value rounding in paise as shared/model.ts calculate().
    // The server re-prices every queued sale and validates inventory on replay.
    Obj localQuote(Arr lines,QString code){
        if(!screens().contains("sale")||lines.isEmpty()||lines.size()>300)return {};
        auto brand=data.value("tenant")["brand"].toObject();
        if(!code.isEmpty() && code.toUpper()!=text(brand,"couponCode")){notice("Unknown coupon code");return {};}
        double percent=code.isEmpty()?0:brand["couponPercent"].toDouble();
        QMap<QString,qint64> reserved;
        for(auto name:pendingSales()){
            auto req=readRequest(name);
            if(req.isEmpty()){notice("Check pending sales before using offline checkout.");return {};}
            for(QJsonValue line:req.value("input")["items"].toArray())
                reserved[line["product_id"].toString()]+=qRound64(line["qty"].toDouble()*1000);
        }
        Arr items;
        double tax=0,total=0;
        for(QJsonValue line:lines){
            auto id=line["product_id"].toString();
            Obj product;
            for(QJsonValue p:data["products"].toArray())if(p["id"]==id){product=p.toObject();break;}
            double n=line["qty"].toDouble();
            if(product.isEmpty() || !(n>0) || n>100000 || std::abs(n*1000-std::round(n*1000))>0.00001 ||
               (product["unit"]!="kg"&&std::floor(n)!=n)){
                notice("Invalid item or quantity");return {};
            }
            if(qRound64(product["stock"].toDouble()*1000)-reserved[id]<qRound64(n*1000)){
                notice("Insufficient cached stock for "+text(product,"name"));return {};
            }
            auto promo=product["promo"].toObject();
            double price=product["price"].toDouble(),gross=std::round(price*n);
            double saving=promo["type"]=="bogo"?std::floor(n/2)*price:0;
            double count=promo["count"].toDouble();
            if(promo["type"]=="bundle"&&count>0)
                saving=std::floor(n/count)*qMax(0.,price*count-promo["price"].toDouble());
            double net=gross-qMin(gross,saving+std::round((gross-saving)*percent/100));
            double vat=std::round(net*product["tax"].toDouble()/10000);
            items.append(Obj{{"name",product["name"]},{"qty",n},{"total",net+vat}});
            tax+=vat;total+=net+vat;
        }
        return {{"items",items},{"tax",tax},{"total",total}};
    }
    void submitSale(Obj input,QString id){
        if(profile.isEmpty()||!screens().contains("sale"))return;
        if(disconnected){
            for(QJsonValue tender:input["payments"].toArray())
                if(tender["method"]!="Cash"){notice("Offline checkout accepts cash only.");return;}
            auto quote=localQuote(input["items"].toArray(),text(input,"coupon"));
            if(quote.isEmpty())return;
            if(quote["total"]!=input.value("payments")[0]["amount"]){
                notice("Review the cached amount before accepting cash.");return;
            }
        }
        Obj request{{"actor",str("actor")},{"tenant",str("tenant")},{"id",id},{"input",input}};
        auto folder=outbox();
        auto name="sale-"+QString::number(QDateTime::currentMSecsSinceEpoch())+"-"+id+".bm";
        if(!saveRequest(name,request)){
            notice("Cannot secure this sale. Check storage and workspace server version.");return;
        }
        auto pending=[=](QString reason){
            clearSale();showPage("sale");
            notice(reason+" · LOCAL-"+id.left(8).toUpper()+" · Pending synchronization");
        };
        if(disconnected){pending("Cash sale saved");return;}
        api("/action/sale",request,[=](QJsonValue result){
            QFile::remove(folder.filePath(name));clearSale();
            feedback="Sale completed. "+result["reference"].toString();sync();
        },false,[=](int status,QString error){
            if(status>=400 && status<500 && status!=408 && status!=429){QFile::remove(folder.filePath(name));notice(error);return;}
            pending("Confirmation unavailable. Do not charge again");
        });
    }
