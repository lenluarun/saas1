    // This file survives sign-out. It is separate from the temporary offline snapshot.
    const QString deviceId="00000000-0000-4000-8000-000000000002";
    QString deviceFile() const {return "device-"+deviceId+".bm";}
    Obj deviceState;
    Obj deviceSnapshot(){
        auto tenant=deviceState.value("tenant").toObject();
        auto brand=tenant["brand"].toObject();
        for(QString key:steps){
            if(key=="name")account[key]=tenant[key];
            else if(brand.contains(key))account[key]=brand[key];
        }
        if(owner())restoreSetup(deviceState.value("setup").toObject());
        Obj snapshot{{"tenant",tenant},{"user",Obj{{"id",str("actor")},{"role",str("role")},{"name",str("operator")}}}};
        if(screens().contains("inventory")||screens().contains("sale")){
            auto products=deviceState.value("products").toArray();
            for(int i=0;i<products.size();++i){
                auto p=products[i].toObject();
                auto expiry=QDate::fromString(text(p,"expiry"),Qt::ISODate);
                p["stockDay"]=stockDate().toString(Qt::ISODate);
                p["availableToday"]=expiry.isValid()&&expiry<stockDate()?0.:p["stock"].toDouble();
                p["availableTomorrow"]=expiry.isValid()&&expiry<=stockDate()?0.:p["stock"].toDouble();
                products[i]=p;
            }
            snapshot["products"]=products;
        }
        if(screens().contains("receipts")||screens().contains("sale"))snapshot["sales"]=deviceState.value("sales");
        if(screens().contains("customers"))snapshot["customers"]=deviceState.value("customers");
        return snapshot;
    }
    bool loadDevice(){
        if(profile.isEmpty()||journalKey.size()!=32)return false;
        if(!QFileInfo::exists(outbox().filePath(deviceFile()))){
            deviceState={{"schema",1},{"revision",0},{"role",str("role")},
                {"tenant",Obj{{"id",str("tenant")},{"name",str("name")},{"brand",Obj{{"currency","INR"}}}}}};
        }else deviceState=readRequest(deviceFile())["input"].toObject();
        return deviceState.value("schema")==1 && deviceState.value("role")==str("role") &&
               deviceState.value("tenant")["id"]==str("tenant") && deviceState.value("revision").toInteger(-1)>=0;
    }
    bool storeDevice(Obj next){
        if(profile.isEmpty()||!outbox().mkpath(".")||deviceState.isEmpty())return false;
        QLockFile lock(outbox().filePath("device.lock"));
        if(!lock.tryLock(500))return false;
        const auto revision=deviceState.value("revision").toInteger();
        if(QFileInfo::exists(outbox().filePath(deviceFile()))){
            auto previous=readRequest(deviceFile())["input"].toObject();
            if(previous.isEmpty()||previous!=deviceState)return false;
        }else if(revision!=0)return false;
        next["revision"]=revision+1;
        if(!saveRequest(deviceFile(),{{"tenant",str("tenant")},{"actor",str("actor")},{"id",deviceId},{"input",next}}))return false;
        deviceState=next;
        setSnapshot(deviceSnapshot());rememberWorkspace();return true;
    }
    void deviceRequest(QString path,Obj post,Callback done,std::function<void(int,QString)> failed){
        auto reject=[=](QString error){if(failed)failed(409,error);else notice(error);};
        if(profile.isEmpty() || journalKey.size()!=32){
            signedOut("Device storage requires a valid workspace key.");return;
        }
        if(path=="/data"){
            if(!loadDevice()){signedOut("Device data could not be verified. The original file was preserved.");return;}
            done(deviceSnapshot());return;
        }
        const auto can=[this](QString id){return screens().contains(id);};
        if(deviceState.isEmpty()||deviceState.value("role")!=str("role")){reject("Reopen the workspace.");return;}
        if(path=="/studio/bills" && post.isEmpty() && can("bills")){done(deviceState.value("bills").toArray());return;}
        if(path=="/native/quote" && can("sale")){
            auto quote=localQuote(post["items"].toArray(),text(post,"coupon"));
            if(!quote.isEmpty())done(quote);
            return;
        }
        if(path=="/register/receipt" && (can("sale")||can("receipts"))){
            for(QJsonValue v:deviceState.value("sales").toArray())if(v["reference"]==post["code"]){done(v);return;}
            reject("Receipt not found on this device.");return;
        }
        Obj next=deviceState, result;
        auto tenant=next["tenant"].toObject(),brand=tenant["brand"].toObject();
        auto input=post["input"].toObject();
        auto op=text(post,path=="/studio/bills"?"operation":"id");
        if(path.startsWith("/action/")||path=="/studio/bills"){
            if(QUuid(op).isNull()){reject("Missing operation ID.");return;}
            auto operations=next["operations"].toObject();
            if(operations.contains(op)){done(operations[op]);return;}
        }else op.clear();
        if(path=="/native/setup" && owner()){
            auto field=text(post,"field"),mode=text(post,"action");
            if(!steps.contains(field)||!QStringList{"save","skip","defer"}.contains(mode)){reject("Check setup details.");return;}
            auto progress=next["setup"].toObject();
            if(mode=="save"){
                if(field=="name")tenant[field]=post["value"];else brand[field]=post["value"];
                tenant["brand"]=brand;next["tenant"]=tenant;
            }
            if(mode!="defer")progress[field]=mode;
            progress["deferred"]=mode=="defer";
            progress["next"]=steps.value(steps.indexOf(field)+(mode=="defer"?0:1));
            next["setup"]=progress;result["setup"]=progress;
        }else if(path=="/settings" && owner()){
            auto updated=post["brand"].toObject();
            double amount=updated["couponPercent"].toVariant().toDouble();
            if(text(post,"name").trimmed().isEmpty()||amount<0||amount>100){reject("Check the name and coupon.");return;}
            updated["couponPercent"]=amount;tenant["name"]=post["name"];tenant["brand"]=updated;next["tenant"]=tenant;
        }else if(path=="/studio/bills" && can("bills")){
            auto bills=next["bills"].toArray();
            auto doc=post["document"].toObject();
            auto coupon=text(doc,"coupon").trimmed().toUpper();
            if(doc["items"].toArray().isEmpty()||(!coupon.isEmpty() && coupon!=text(brand,"couponCode")) ||
               !QDate::fromString(text(doc,"date"),Qt::ISODate).isValid()||
               !QDate::fromString(text(doc,"due"),Qt::ISODate).isValid()){
                reject("Check dates, items and coupon.");return;
            }
            doc["couponPercent"]=coupon.isEmpty()?0.:brand["couponPercent"].toDouble();
            auto quote=invoiceQuote(doc,doc["couponPercent"].toDouble());
            int index=-1;
            for(int i=0;i<bills.size();++i)if(bills.at(i)["id"]==post["id"])index=i;
            if(post.contains("id") && (index<0 || bills.at(index)["version"]!=post["version"] || bills.at(index)["paid_at"].isString())){
                reject("This bill has changed. Reopen it to edit.");return;
            }
            Obj bill=index<0?Obj{{"id",uuid()},{"reference","INV-"+QString::number(bills.size()+1)}}:bills.at(index).toObject();
            bill["version"]=post["version"].toInt()+1;bill["document"]=doc;bill["total"]=quote["total"];
            if(index<0)bills.prepend(bill);else bills[index]=bill;
            next["bills"]=bills;result["reference"]=bill["reference"];
        }else if(path=="/action/product" && can("inventory")){
            auto products=next["products"].toArray();
            int at=-1;
            for(int i=0;i<products.size();++i){
                auto p=products.at(i);
                if(input.contains("id")&&p["id"]==input["id"]){at=i;continue;}
                if((!text(input,"sku").isEmpty()&&input["sku"]==p["sku"]) ||
                   (!text(input,"barcode").isEmpty()&&input["barcode"]==p["barcode"])){
                    reject("SKU or barcode already in use.");return;
                }
            }
            if(str("role")=="floor"){
                if(at<0){reject("Select an existing product.");return;}
                auto previous=products.at(at).toObject();previous["price"]=input["price"];input=previous;
            }
            const double amount=input["stock"].toDouble(-1);
            if(text(input,"name").trimmed().isEmpty()||text(input,"sku").trimmed().isEmpty()||
               input["price"].toDouble(-1)<0||input["price"].toDouble()>100000000||amount<0||amount>1000000||
               input["tax"].toDouble()<0||input["tax"].toDouble()>10000||
               (input["unit"]!="kg"&&std::floor(amount)!=amount)||std::round(amount*1000)/1000!=amount||
               (at<0&&input.contains("id"))||(at>=0&&input.contains("previous_stock")&&input["previous_stock"]!=products.at(at)["stock"])){
                reject("Check the product name, SKU, price, tax and current stock.");return;
            }
            input.remove("previous_stock");
            if(at<0){input["id"]=uuid();products.append(input);}else products[at]=input;
            next["products"]=products;
        }else if(path=="/action/customer" && can("customers")){
            auto customers=next["customers"].toArray();
            if(text(input,"name").trimmed().isEmpty()){reject("Enter a customer name.");return;}
            input["id"]=uuid();customers.append(input);next["customers"]=customers;
        }else if(path=="/action/sale" && can("sale")){
            auto quote=localQuote(input["items"].toArray(),text(input,"coupon"));
            if(quote.isEmpty())return;
            qint64 amount=0;
            for(QJsonValue pay:input["payments"].toArray()){
                if(!QStringList{"Cash","Card","UPI"}.contains(pay["method"].toString())||pay["amount"].toInteger()<=0){
                    reject("Choose cash, card or UPI and verify the amount.");return;
                }
                amount+=pay["amount"].toInteger();
            }
            if(input.contains("exchange")||amount!=quote["total"].toInteger()||!amount){
                reject("Check the current total and payments.");return;
            }
            auto products=next["products"].toArray(),items=quote["items"].toArray();
            int row=0;
            for(QJsonValue line:input["items"].toArray()){
                for(int i=0;i<products.size();++i){
                    auto p=products.at(i).toObject();if(p["id"]!=line["product_id"])continue;
                    p["stock"]=std::round((p["stock"].toDouble()-line["qty"].toDouble())*1000)/1000;
                    if(p["stock"].toDouble()<0){reject("Not enough stock.");return;}
                    products[i]=p;
                }
                auto item=items.at(row).toObject();item["product_id"]=line["product_id"];items[row++]=item;
            }
            next["products"]=products;
            auto sales=next["sales"].toArray();
            quote["items"]=items;quote["id"]=op;quote["reference"]="POS-"+QString::number(sales.size()+1);
            quote["status"]="Paid";quote["channel"]="Retail POS";quote["payments"]=input["payments"];
            quote["cashier"]=str("operator");quote["cashier_id"]=str("actor");quote["customer"]=input["phone"];
            quote["customer_id"]=input["customer_id"];quote["seller"]=tenant;
            quote["created_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            sales.prepend(quote);next["sales"]=sales;result["reference"]=quote["reference"];
        }else {reject("This action is unavailable in this Local build. No data was sent.");return;}
        if(!op.isEmpty()){
            auto operations=next["operations"].toObject();operations[op]=result;next["operations"]=operations;
        }
        if(!storeDevice(next)){reject("Cannot save. Refresh and check storage. The original data was preserved.");return;}
        done(result);
    }
