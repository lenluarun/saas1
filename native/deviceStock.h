    // All quantities in the stock calculations are thousandths. Commit the changed
    // lots and product balances in one encrypted device revision.
    static qint64 units(double n){return qRound64(n*1000);}
    static bool validQty(double n,QString unit){
        return n>0&&n<=1000000&&units(n)/1000.==n&&(unit=="kg"||std::floor(n)==n);
    }
    static int indexOfId(Arr rows,QJsonValue id){
        if(id.toString().isEmpty())return -1;
        for(int i=0;i<rows.size();++i)if(rows.at(i)["id"]==id)return i;
        return -1;
    }
    Obj openingLot(Obj p,double n){
        return {{"id",uuid()},{"product_id",p["id"]},{"batch",text(p,"batch").isEmpty()?"OPEN":text(p,"batch")},
                {"expiry",text(p,"expiry")},{"quantity",n},{"bins",Arr{}}};
    }
    Arr deviceLots(const Obj &state){
        auto lots=state["lots"].toArray();
        QSet<QString> known;
        for(QJsonValue v:lots)known.insert(v["product_id"].toString());
        for(QJsonValue p:state["products"].toArray())
            if(!known.contains(p["id"].toString()))lots.append(openingLot(p.toObject(),p["stock"].toDouble()));
        return lots;
    }
    bool takeStock(Arr &lots,QJsonValue product,qint64 needed,Arr &taken,bool sale){
        QMultiMap<QString,int> order;
        for(int i=0;i<lots.size();++i){
            auto v=lots.at(i);if(v["product_id"]!=product)continue;
            auto expiry=v["expiry"].toString().left(10);
            if(!expiry.isEmpty()&&sale){
                auto d=QDate::fromString(expiry,Qt::ISODate);if(!d.isValid()||d<stockDate())continue;
            }
            order.insert(expiry.isEmpty()?"9999-12-31":expiry,i);
        }
        for(int i:order){
            auto lot=lots.at(i).toObject();
            auto available=units(lot["quantity"].toDouble()),use=qMin(needed,available);
            if(use<=0)continue;
            auto remaining=available-use;
            lot["quantity"]=remaining/1000.;
            Arr bins;
            for(QJsonValue b:lot["bins"].toArray()){
                auto bin=b.toObject();auto keep=qMin(remaining,units(bin["quantity"].toDouble()));
                if(keep>0){bin["quantity"]=keep/1000.;bins.append(bin);remaining-=keep;}
            }
            lot["bins"]=bins;lots[i]=lot;
            taken.append(Obj{{"id",lot["id"]},{"qty",use/1000.}});
            needed-=use;if(!needed)return true;
        }
        return !needed;
    }
    bool receiveStock(Obj &next,Obj input){
        auto products=next.value("products").toArray();
        auto at=indexOfId(products,input["product_id"]);if(at<0)return false;
        auto p=products.at(at).toObject();auto n=input["quantity"].toDouble();
        auto batch=text(input,"batch").trimmed(),expiry=text(input,"expiry").trimmed();
        if(!validQty(n,text(p,"unit"))||batch.isEmpty()||batch.size()>120||
           (!expiry.isEmpty()&&!QDate::fromString(expiry,Qt::ISODate).isValid()))return false;
        auto total=units(p["stock"].toDouble())+units(n);if(total>1000000000)return false;
        auto lots=next.value("lots").toArray();
        int found=-1;
        for(int i=0;i<lots.size();++i)if(lots.at(i)["product_id"]==p["id"]&&lots.at(i)["batch"]==batch){found=i;break;}
        if(found<0){
            auto lot=openingLot(p,n);lot["batch"]=batch;lot["expiry"]=expiry;lots.append(lot);
        }else{
            auto lot=lots.at(found).toObject();if(text(lot,"expiry")!=expiry)return false;
            lot["quantity"]=(units(lot["quantity"].toDouble())+units(n))/1000.;lots[found]=lot;
        }
        p["stock"]=total/1000.;products[at]=p;next["products"]=products;next["lots"]=lots;return true;
    }
    QString importStock(Obj &next,Arr input){
        QString error;
        auto rows=StockFiles::parse(QJsonDocument(input).toJson(QJsonDocument::Compact),"json",error);
        if(!error.isEmpty())return error;
        auto products=next.value("products").toArray(),lots=next.value("lots").toArray();
        QSet<QString> codes;
        for(QJsonValue p:products)for(QString key:{"sku","barcode"})codes.insert(p[key].toString().toCaseFolded());
        for(QJsonValue item:rows){
            auto p=item.toObject();
            auto sku=text(p,"sku").toCaseFolded(),barcode=text(p,"barcode").toCaseFolded();
            if(codes.contains(sku)||codes.contains(barcode))return "SKU or barcode already in use. No items were imported.";
            codes.insert(sku);codes.insert(barcode);
            if(!p.contains("regular"))p["regular"]=p["price"];
            for(QString key:{"regular","price","tax"})p[key]=qRound64(p[key].toDouble()*100);
            p["id"]=uuid();products.append(p);lots.append(openingLot(p,p["stock"].toDouble()));
        }
        next["products"]=products;next["lots"]=lots;return {};
    }
#ifdef BM_INTEGRATION_TEST
    bool sampleStock(Obj &next,Obj input){
        if(!owner()||input["confirm"]!=str("tenant")||!pendingEdits().isEmpty()||!pendingSales().isEmpty()||
           !next.value("holds").toArray().isEmpty()||!next.value("sales").toArray().isEmpty())return false;
        QFile source(":/catalog.json");if(!source.open(QIODevice::ReadOnly))return false;
        auto samples=QJsonDocument::fromJson(source.readAll()).array();if(samples.isEmpty())return false;
        Arr rows;
        for(QJsonValue raw:samples){
            auto p=raw.toObject();p.remove("source");p.remove("image");p["sku"]="DEMO-"+text(p,"barcode");
            p["unit"]="ea";p["stock"]=20;p["reorder"]=5;
            p["price"]=p["price"].toDouble()/100.;p["regular"]=p["regular"].toDouble()/100.;
            rows.append(p);
        }
        auto saved=next.value("products").toArray();auto lots=next.value("lots").toArray();
        next["products"]=Arr{};next["lots"]=Arr{};
        if(!importStock(next,rows).isEmpty())return false;
        next["previousCatalog"]=Obj{{"products",saved},{"lots",lots},{"revision",next["revision"].toInteger()+1}};
        return true;
    }
#endif
