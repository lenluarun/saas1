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
    QStringList pendingPacks() const {
        return outbox().entryList({"pack-*.bm"},QDir::Files|QDir::NoSymLinks,QDir::Name);
    }
    QString packFile() const {return "pack-"+text(packingRequest,"id")+".bm";}
    bool restorePacking(){
        const auto files=pendingPacks();
        if(files.isEmpty())return packingRequest.isEmpty();
        if(files.size()!=1)return false;
        const auto saved=readRequest(files.first());
        auto input=saved.value("input").toObject();
        if(text(input,"tracking").isEmpty() || text(input,"code").isEmpty() ||
            files.first()!="pack-"+text(saved,"id")+".bm" ||
            (!packingRequest.isEmpty() && packingRequest!=saved))return false;
        packingRequest=saved;
        return true;
    }
    // An acknowledgement survives ordinary refreshes, including sync() clearing
    // rejected operations. Retry only the local delete for the rest of this login.
    QSet<QString> syncedEdits;
#ifdef BM_INTEGRATION_TEST
    QString lockedEdit;
#endif
    bool removeSyncedEdit(const QString &name){
#ifdef BM_INTEGRATION_TEST
        if(name==lockedEdit)return false;
#endif
        return outbox().remove(name);
    }
    QStringList pendingEdits() const {
        auto files=outbox().entryList({"edit-*.bm"},QDir::Files|QDir::NoSymLinks,QDir::Name);
        files.removeIf([this](const QString &file){return syncedEdits.contains(file);});
        return files;
    }
    bool adjustBins(Arr &lots,Obj input) {
        auto from=text(input,"from").trimmed().toUpper(),to=text(input,"location").trimmed().toUpper();
        if(to.size()>60||to.contains(QRegularExpression("[\\x00-\\x1f]")))return false;
        double n=input["quantity"].toDouble();
        if(to.isEmpty()||to==from||!(n>0)||n>1000000||qRound64(n*1000)/1000.0!=n)return false;
        for(QJsonValue p:data["products"].toArray())
            if(p["id"]==input["product_id"]&&p["unit"]=="ea"&&std::floor(n)!=n)return false;
        for(int i=0;i<lots.size();++i){
            auto lot=lots[i].toObject();
            if(lot["id"]!=input["lot"]||lot["product_id"]!=input["product_id"])continue;
            QMap<QString,qint64> bins;
            QStringList order; // The server picks stock in placement order.
            auto left=qRound64(lot["quantity"].toDouble()*1000),units=qRound64(n*1000);
            for(QJsonValue b:lot["bins"].toArray()){
                auto v=qRound64(b["quantity"].toDouble()*1000);
                const auto name=b["location"].toString();
                if(!bins.contains(name))order<<name;
                bins[name]+=v;left-=v;
            }
            if((from.isEmpty()?left:bins[from])<units)return false;
            if(!from.isEmpty())bins[from]-=units;
            if(!bins.contains(to))order<<to;
            bins[to]+=units;Arr next;
            for(auto loc:order)if(bins[loc]>0)next.append(Obj{{"location",loc},{"quantity",bins[loc]/1000.}});
            if(next.size()>200)return false;
            lot["bins"]=next;lots[i]=lot;return true;
        }
        return false;
    }
    Arr localLots(){
        Arr lots=data["lots"].toArray();
        for(auto file:pendingEdits()){
            auto r=readRequest(file);
            if(r["path"]=="/action/putAway"&&!rejected.contains(file))adjustBins(lots,r["input"].toObject());
        }
        return lots;
    }
    void dispatchEdit(QString name,Obj request,QString title,bool replay){
        auto path=text(request,"path");
        if(path!="/studio/bills"&&path!="/action/putAway")return;
        auto queued=[=]{feedback="Saved on device · Pending sync · "+text(request,"id").left(8);showPage(page);};
        if(disconnected){queued();return;}
        api(path,path=="/studio/bills"?request["input"].toObject():request,[=](QJsonValue result){
            const bool removed=removeSyncedEdit(name);
            if(!removed){
                syncedEdits.insert(name);
                if(replay){
                    notice("Synced. Unable to remove the local copy. Cleanup will retry automatically.");
                    replayPending();
                    return;
                }
            }
            feedback=title+" "+result["reference"].toString();
            if(!removed)feedback+=" · Local cleanup pending.";
            if(!replay&&path=="/studio/bills")showPage(page);
            else if(replay)sync();else refreshAfterWrite();
        },replay,[=](int status,QString error){
            if(status==401||status==403)return; // Sign-in will resume the same encrypted request.
            if(status>=400 && status<500 && status!=408 && status!=429){
                if(replay)rejected.insert(name);else outbox().remove(name);
                notice(error);return;
            }
            disconnected=true;
            if(!replay)queued();else notice("Pending synchronization · "+error);
        });
    }
    void sendEdit(QString path,Obj input,QString id,QString title){
#ifdef BM_DEVICE_ONLY
        if(path=="/studio/bills"){
            api(path,input,[=](QJsonValue result){
                feedback=title+" "+result["reference"].toString();showPage(page);
            });return;
        }
        notice("This inventory action is unavailable on this device.");return;
#endif
        if(path=="/action/putAway"){
            auto lots=localLots();
            if(!adjustBins(lots,input)){notice("Check batch, source shelf, destination and quantity available.");return;}
        }
        Obj request{{"actor",str("actor")},{"tenant",str("tenant")},{"id",id},{"input",input},{"path",path}};
        auto name="edit-"+QString::number(QDateTime::currentMSecsSinceEpoch())+"-"+id+".bm";
        if(!saveRequest(name,request)){notice("Unable to save locally. Check storage and workspace access.");return;}
        dispatchEdit(name,request,title,false);
    }
    void clearSale(){
        cart={};coupon.clear();mobile.clear();customerId.clear();customerName.clear();customerEmail.clear();exchangeNote={};
    }
    void replaySale(){
        if(waiting||profile.isEmpty()||!screens().contains("sale"))return;
        auto queue=pendingSales();
        queue.removeIf([this](const QString &file){return rejected.contains(file);});
        if(queue.isEmpty())return;
        const auto name=queue.first();
        auto request=readRequest(name);
        if(request.isEmpty()){notice("Unable to read a pending checkout. Check the local queue.");return;}
        request.remove("localReceipt");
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
        double tax=0,total=0,subtotal=0,discount=0;
        for(QJsonValue line:lines){
            auto id=line["product_id"].toString();
            Obj product;
            for(QJsonValue p:data["products"].toArray())if(p["id"]==id){product=p.toObject();break;}
            double n=line["qty"].toDouble();
            if(product.isEmpty() || !(n>0) || n>100000 || std::abs(n*1000-std::round(n*1000))>0.00001 ||
               (product["unit"]!="kg"&&std::floor(n)!=n)){
                notice("Invalid item or quantity");return {};
            }
            if(!product.contains("stockDay")){
                notice("Reconnect to check batch expiry before selling from this cache.");return {};
            }
            if(qRound64(availableStock(product)*1000)-reserved[id]<qRound64(n*1000)){
                notice("Insufficient unexpired stock for "+text(product,"name"));return {};
            }
            reserved[id]+=qRound64(n*1000);
            auto promo=product["promo"].toObject();
            double price=product["price"].toDouble(),gross=std::round(price*n);
            double saving=promo["type"]=="bogo"?std::floor(n/2)*price:0;
            double count=promo["count"].toDouble();
            if(promo["type"]=="bundle"&&count>0)
                saving=std::floor(n/count)*qMax(0.,price*count-promo["price"].toDouble());
            double net=gross-qMin(gross,saving+std::round((gross-saving)*percent/100));
            double vat=std::round(net*product["tax"].toDouble()/10000);
            items.append(Obj{{"name",product["name"]},{"qty",n},{"price",price},{"total",net+vat},
                {"product_id",id},{"regular",product["regular"].toDouble(price)},{"coupon_discount",gross-net-saving},
                {"unit",product["unit"]},{"tax_amount",vat},{"discount",gross-net},{"tax",product["tax"]}});
            subtotal+=gross;discount+=gross-net;
            tax+=vat;total+=net+vat;
        }
        return {{"items",items},{"tax",tax},{"total",total},{"subtotal",subtotal},{"discount",discount}};
    }
    void submitSale(Obj input,QString id,Obj quoted,QString paper={}){
        if(profile.isEmpty()||!screens().contains("sale")){
            notice("Sale access is unavailable. Sign in again or check your role with the owner.");return;
        }
#ifdef BM_DEVICE_ONLY
        api("/action/sale",{{"id",id},{"input",input}},[=](QJsonValue result){
            clearSale();feedback="Sale saved on device. "+result["reference"].toString();
            if(!paper.isEmpty())for(QJsonValue v:data["sales"].toArray())if(v["id"]==id){
                receipt(v.toObject(),paper);notice(feedback);feedback.clear();return;
            }
            showPage("sale");
        });return;
#endif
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
        // A pending receipt must use the original quote even if the catalog changes.
        Obj receipt{{"reference","LOCAL-"+id.left(8).toUpper()},{"cashier",str("operator")},
                    {"payments",input["payments"]},{"created_at",QDateTime::currentDateTimeUtc().toString(Qt::ISODate)}};
        for(QString key:{"items","subtotal","discount","tax","total"})
            if(quoted.contains(key))receipt[key]=quoted.value(key);
        auto local=request;
        local["localReceipt"]=receipt;
        if(!saveRequest(name,local)){
            notice("Cannot secure this sale. Check storage and workspace server version.");return;
        }
        auto pending=[=](QString reason){
            clearSale();showPage("sale");
            auto *receipt=card(body,"Local receipt · "+id.left(8).toUpper());
            label(receipt,str("name")+" · "+str("operator")+" · "+QDateTime::currentDateTime().toString("dd MMM HH:mm"));
            for(QJsonValue line:input["items"].toArray()){
                for(QJsonValue p:data["products"].toArray())if(p["id"]==line["product_id"])
                    label(receipt,p["name"].toString()+" × "+number(line["qty"].toDouble()));
            }
            for(QJsonValue pay:input["payments"].toArray())
                label(receipt,pay["method"].toString()+" · "+money(pay["amount"].toDouble()));
            label(receipt,"Pending confirmation · Keep this reference until sync completes.","muted");
            notice(reason+" · LOCAL-"+id.left(8).toUpper()+" · Pending synchronization");
        };
        if(disconnected){pending("Cash sale saved");return;}
        api("/action/sale",request,[=](QJsonValue result){
            QFile::remove(folder.filePath(name));clearSale();
            feedback="Sale completed. "+result["reference"].toString();
            if(!paper.isEmpty()&&str("storage")=="cloud"){
                Obj saved=quoted;
                for(QString k:{"id","reference","customer","customer_id","details"})
                    if(!result[k].isUndefined())saved[k]=result[k];
                saved["status"]="Completed";saved["payments"]=input["payments"];
                saved["created_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODate);
                if(input["qr"].toBool())saved["receiptCode"]=result["token"];
                this->receipt(saved,paper);notice(feedback);feedback.clear();refreshAfterWrite(true);
            }else{
                closePayment();refreshAfterWrite();
            }
        },false,[=](int status,QString error){
            if(status==401||status==403)return; // Keep the operation until this operator is authorized again.
            if(status>=400 && status<500 && status!=408 && status!=429){QFile::remove(folder.filePath(name));notice(error);return;}
            pending("Confirmation unavailable. Do not charge again");
        });
    }
