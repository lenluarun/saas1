    // This file survives sign-out. It is separate from the temporary offline snapshot.
    const QString deviceId="00000000-0000-4000-8000-000000000002";
    QString deviceFile() const {return "device-"+deviceId+".bm";}
    Obj deviceState;
    Arr loadedLots;
#include "deviceStock.h"
#include "deviceReturns.h"
#include "deviceOperations.h"
    Obj deviceSnapshot(){
        auto tenant=deviceState.value("tenant").toObject();
        auto brand=tenant["brand"].toObject();
        for(QString key:steps){
            if(key=="name")account[key]=tenant[key];
            else if(brand.contains(key))account[key]=brand[key];
        }
        if(owner())restoreSetup(deviceState.value("setup").toObject());
        Obj snapshot{{"tenant",tenant},{"user",Obj{{"id",str("actor")},{"role",str("role")},{"name",str("operator")}}}};
        if(screens().contains("inventory")||screens().contains("sale")||screens().contains("orders")||screens().contains("pack")){
            auto products=deviceState.value("products").toArray();
            QMap<QString,qint64> today,tomorrow;
            for(QJsonValue lot:loadedLots){
                auto expiry=lot["expiry"].toString().left(10);
                auto d=QDate::fromString(expiry,Qt::ISODate);
                auto id=lot["product_id"].toString();auto n=units(lot["quantity"].toDouble());
                if(expiry.isEmpty()||d>=stockDate())today[id]+=n;
                if(expiry.isEmpty()||d>stockDate())tomorrow[id]+=n;
            }
            if(screens().contains("inventory"))snapshot["lots"]=loadedLots;
            if(screens().contains("sale"))snapshot["holds"]=deviceState.value("holds").toArray();
#ifdef BM_INTEGRATION_TEST
            snapshot["testCatalog"]=owner();
            snapshot["canUndoCatalog"]=deviceState.value("previousCatalog")["revision"]==deviceState["revision"];
#endif
            for(int i=0;i<products.size();++i){
                auto p=products[i].toObject();
                p["stockDay"]=stockDate().toString(Qt::ISODate);
                p["availableToday"]=today[text(p,"id")]/1000.;
                p["availableTomorrow"]=tomorrow[text(p,"id")]/1000.;
                products[i]=p;
            }
            snapshot["products"]=products;
        }
        if(screens().contains("receipts")||screens().contains("sale"))snapshot["sales"]=deviceState.value("sales");
        if(screens().contains("orders"))snapshot["orders"]=deviceState.value("orders").toArray();
        if(screens().contains("events")){
            Arr events;
            for(QJsonValue e:deviceState.value("events").toArray())
                if(str("assignedEvent").isEmpty()||e["id"]==str("assignedEvent"))events.append(e);
            snapshot["events"]=events;
        }
        if(screens().contains("customers"))snapshot["customers"]=deviceState.value("customers");
        return snapshot;
    }
    bool loadDevice(){
        if(profile.isEmpty()||journalKey.size()!=32)return false;
        if(!QFileInfo::exists(outbox().filePath(deviceFile()))){
            deviceState={{"schema",1},{"revision",0},{"role",str("role")},
                {"tenant",Obj{{"id",str("tenant")},{"name",str("name")},{"brand",Obj{{"currency","INR"}}}}}};
        }else deviceState=readRequest(deviceFile())["input"].toObject();
        loadedLots=deviceLots(deviceState);
        return deviceState.value("schema")==1 && deviceState.value("role")==str("role") &&
               deviceState.value("tenant")["id"]==str("tenant") && deviceState.value("revision").toInteger(-1)>=0;
    }
    bool emptyDevice() const{
        return owner()&&!profile.isEmpty()&&journalKey.size()==32&&deviceState.value("revision").toInteger(-1)==0&&
            !QFileInfo::exists(outbox().filePath(deviceFile()))&&pendingSales().isEmpty()&&pendingEdits().isEmpty()&&pendingGates().isEmpty()&&cart.isEmpty()&&packingRequest.isEmpty();
    }
    Obj backupState(const QByteArray &bytes){
        if(!owner()||profile.isEmpty())return {};
        auto saved=decodeRequest(deviceFile(),bytes);
        auto state=saved["input"].toObject();
        if(saved["id"]!=deviceId||state["schema"]!=1||state["role"]!=str("role")||state.value("tenant")["id"]!=str("tenant")||
           state["revision"].toInteger(-1)<1||!state.value("tenant").isObject())return {};
        for(QString key:{"products","customers","sales","lots","bills","holds","orders","events","bookings","passes"}){
            if(!state.contains(key)||state.value(key).isNull())continue;
            if(!state[key].isArray())return {};
            QSet<QString> ids;
            for(QJsonValue item:state[key].toArray()){
                auto id=item["id"].toString();if(id.isEmpty()||ids.contains(id))return {};
                ids.insert(id);
            }
        }
        return state;
    }
    bool restoreDevice(const QByteArray &bytes){
        auto saved=backupState(bytes);
        return !saved.isEmpty()&&emptyDevice()&&storeDevice(saved,true);
    }
    void restoreScreen(){
        if(!emptyDevice()){notice("Restore requires a new empty profile with no pending sales or edits.");return;}
        auto path=QFileDialog::getOpenFileName(this,"Restore encrypted data",{},"Encrypted Local backup (*.bm)");
        if(path.isEmpty())return;
        QFile file(path);
        if(!file.open(QIODevice::ReadOnly)){notice("Could not open this backup.");return;}
        auto bytes=file.read(32*1024*1024+45);file.close();
        auto saved=backupState(bytes);
        if(saved.isEmpty()){notice("Backup could not be verified for this workspace, operator and key.");return;}
        auto *box=reset(true);label(box,"Restore encrypted device data","brand");
        label(box,saved.value("tenant")["name"].toString());
        label(box,number(saved["products"].toArray().size())+" products · "+number(saved["sales"].toArray().size())+
            " receipts · "+number(saved["bills"].toArray().size())+" bills");
        label(box,"This restores your Local workspace on this device. The original backup remains unchanged.","muted");
        button(box,"Confirm restore",[=]{
            if(!restoreDevice(bytes)){notice("Restore failed. Check available space and that the device is still empty.");return;}
            feedback="Device data restored.";showPage("home");
        },"primary");finishForm(box,"Cancel");
    }
    bool storeDevice(Obj next,bool restoring=false){
        if(profile.isEmpty()||!outbox().mkpath(".")||deviceState.isEmpty())return false;
        QLockFile lock(outbox().filePath("device.lock"));
        if(!lock.tryLock(500))return false;
        if(restoring&&!emptyDevice())return false;
        const auto revision=deviceState.value("revision").toInteger();
        if(QFileInfo::exists(outbox().filePath(deviceFile()))){
            auto previous=readRequest(deviceFile())["input"].toObject();
            if(previous.isEmpty()||previous!=deviceState)return false;
        }else if(revision!=0)return false;
        if(!restoring)next["revision"]=revision+1;
        if(!saveRequest(deviceFile(),{{"tenant",str("tenant")},{"actor",str("actor")},{"id",deviceId},{"input",next}}))return false;
        deviceState=next;loadedLots=deviceLots(next);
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
        if(path=="/studio/bookings"&&post.isEmpty()&&can("bookings")){done(deviceState.value("bookings").toArray());return;}
        if(path=="/verify-ticket"&&can("checkin")){done(localPass(deviceState,post,false));return;}
        if(path.startsWith("/tokens/order/")&&can("orders")){
            auto list=deviceState.value("orders").toArray();int i=indexOfId(list,QUrl::fromPercentEncoding(path.mid(14).toUtf8()));
            if(i>=0)done(Obj{{"token",list.at(i)["tracking"]}});else reject("Order unavailable.");return;
        }
        if((path.startsWith("/tokens/loyalty/")||path=="/loyalty")&&can("customers")&&can("sale")){
            for(QJsonValue c:deviceState.value("customers").toArray()){
                auto token="bm-member:"+c["id"].toString();
                if(path=="/loyalty"&&post["token"]==token){done(Obj{{"id",c["id"]}});return;}
                if(path=="/tokens/loyalty/"+c["id"].toString()){done(Obj{{"token",token}});return;}
            }
            reject("Loyalty card unavailable.");return;
        }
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
        if(path.startsWith("/lots/") && can("inventory")){
            Arr list;auto id=QUrl::fromPercentEncoding(path.mid(6).toUtf8());
            for(QJsonValue v:loadedLots)if(v["product_id"]==id)list.append(v);
            done(list);return;
        }
        Obj next=deviceState, result;next["lots"]=loadedLots;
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
            auto bills=next.value("bills").toArray();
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
            Obj bill=index<0?Obj{{"id",uuid()},{"reference",QString("INV-%1").arg(bills.size()+1,7,10,QChar('0'))}}:bills.at(index).toObject();
            bill["version"]=post["version"].toInt()+1;bill["document"]=doc;bill["total"]=quote["total"];
            if(index<0)bills.prepend(bill);else bills[index]=bill;
            next["bills"]=bills;result["reference"]=bill["reference"];
        }else if(path=="/action/newOrder"||path=="/action/pack"){
            auto error=deviceOrder(next,path,input,op,result);if(!error.isEmpty()){reject(error);return;}
        }else if(path=="/action/event"||path=="/action/issue"||path=="/action/deleteEvent"||path=="/action/restoreEvent"){
            auto error=deviceEvent(next,path,input,op,result);if(!error.isEmpty()){reject(error);return;}
        }else if(path=="/action/checkin"&&can("checkin")){
            result=localPass(next,input,true);if(result["status"]!="valid"){done(result);return;}
        }else if(path=="/action/receive"&&can("receive")&&(owner()||str("role")=="manager")){
            if(!receiveStock(next,input)){reject("Check quantity, batch and expiry. Use the same expiry for an existing batch.");return;}
        }else if(path=="/action/putAway"&&can("putAway")){
            auto lots=next.value("lots").toArray();
            if(!adjustBins(lots,input)){reject("Check batch, source shelf, destination and quantity available.");return;}
            next["lots"]=lots;
        }else if(path=="/action/importProducts"&&can("inventory")&&(owner()||str("role")=="manager")){
            auto error=importStock(next,input["rows"].toArray());if(!error.isEmpty()){reject(error);return;}
#ifdef BM_INTEGRATION_TEST
        }else if(path=="/action/starter"&&can("inventory")&&owner()){
            if(!sampleStock(next,input)){reject("Test catalog unavailable. Check the business ID and existing transactions.");return;}
        }else if(path=="/action/undoStarter"&&can("inventory")&&owner()){
            auto prior=next["previousCatalog"].toObject();
            if(prior["revision"]!=next["revision"]){reject("The inventory changed after loading samples.");return;}
            next["products"]=prior["products"];next["lots"]=prior["lots"];next.remove("previousCatalog");
#endif
        }else if(path=="/action/product" && can("inventory")&&(owner()||str("role")=="manager"||str("role")=="floor")){
            auto products=next.value("products").toArray();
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
                auto previous=products.at(at).toObject();previous["price"]=input["price"];
                previous["regular"]=qMax(input["price"].toDouble(),previous["regular"].toDouble());input=previous;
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
            auto lots=loadedLots;
            if(at<0){input["id"]=uuid();products.append(input);lots.append(openingLot(input,amount));}
            else {
                auto before=products.at(at).toObject();
                if(input["unit"]!=before["unit"]&&(before["stock"].toDouble()>0||!next.value("sales").toArray().isEmpty())){
                    reject("Keep the unit used in existing batches and receipts.");return;
                }
                auto delta=units(amount)-units(before["stock"].toDouble());Arr removed;
                if(delta<0&&!takeStock(lots,input["id"],-delta,removed,false)){reject("Check current batches.");return;}
                if(delta>0){
                    auto extra=openingLot(input,delta/1000.);
                    extra["batch"]="ADJ-"+op.left(8);lots.append(extra);
                }
                products[at]=input;
            }
            next["lots"]=lots;
            next["products"]=products;
        }else if(path=="/action/customer" && can("customers")){
            auto customers=next.value("customers").toArray();
            if(text(input,"name").trimmed().isEmpty()){reject("Enter a customer name.");return;}
            if(!text(input,"phone").isEmpty()){
                auto phone=memberPhone(text(input,"phone"));
                if(phone.isEmpty()){reject("Check the mobile number.");return;}
                for(QJsonValue c:customers)if(memberPhone(c["phone"].toString())==phone){reject("Customer already exists.");return;}
                input["phone"]=phone;
            }
            input["wallet"]=0;input["points"]=0;
            input["id"]=uuid();customers.append(input);next["customers"]=customers;
        }else if((path=="/action/hold"||path=="/action/resume")&&can("sale")){
            auto holds=next.value("holds").toArray();
            if(path=="/action/hold"){
                auto lines=input["items"].toArray();
                if(lines.isEmpty()||localQuote(lines,{}).isEmpty()){reject("Check cart before holding.");return;}
                holds.append(Obj{{"id",op},{"name",input["name"]},{"items",lines},{"cashier_id",str("actor")}});
            }else{
                int i=indexOfId(holds,input["id"]);
                if(i<0||holds.at(i)["cashier_id"]!=str("actor")||localQuote(holds.at(i)["items"].toArray(),{}).isEmpty()){
                    reject("Check held cart and available stock.");return;
                }
                result["items"]=holds.takeAt(i)["items"];
            }
            next["holds"]=holds;
        }else if((path=="/native/return-quote"||path=="/action/returnItems")&&can("sale")&&(owner()||str("role")=="cashier")){
            bool confirm=path=="/action/returnItems";
            result=deviceReturn(next,confirm?input:post,confirm);
            if(result.isEmpty()){reject("Reopen the receipt and check remaining quantities and refund totals.");return;}
            if(!confirm){done(result);return;}
        }else if(path=="/action/sale" && can("sale")){
            auto quote=localQuote(input["items"].toArray(),text(input,"coupon"));
            if(quote.isEmpty())return;
            qint64 amount=0,credit=0;QSet<QString> methods,seen;
            auto lots=loadedLots;
            for(QJsonValue item:input["items"].toArray()){
                auto id=item["product_id"].toString();if(seen.contains(id)){reject("Combine duplicate items.");return;}
                seen.insert(id);
            }
            for(QJsonValue pay:input["payments"].toArray()){
                auto method=pay["method"].toString();
                if(!QStringList{"Cash","Card","UPI","Store credit","Wallet"}.contains(method)||methods.contains(method)||
                   pay["amount"].toInteger()<=0||pay["amount"].toInteger()>2147483647){
                    reject("Verify the payment method and amount.");return;
                }
                methods.insert(method);
                if(method=="Store credit")credit=pay["amount"].toInteger();
                amount+=pay["amount"].toInteger();
            }
            if(amount!=quote["total"].toInteger()||!amount||amount>2147483647){
                reject("Check the current total and payments.");return;
            }
            auto products=next.value("products").toArray(),items=quote["items"].toArray();
            int row=0;
            for(QJsonValue line:input["items"].toArray()){
                for(int i=0;i<products.size();++i){
                    auto p=products.at(i).toObject();if(p["id"]!=line["product_id"])continue;
                    p["stock"]=std::round((p["stock"].toDouble()-line["qty"].toDouble())*1000)/1000;
                    if(p["stock"].toDouble()<0){reject("Not enough stock.");return;}
                    products[i]=p;
                }
                Arr taken;
                if(!takeStock(lots,line["product_id"],units(line["qty"].toDouble()),taken,true)){reject("Insufficient unexpired batches.");return;}
                auto item=items.at(row).toObject();item["lots"]=taken;item["product_id"]=line["product_id"];items[row++]=item;
            }
            next["products"]=products;
            next["lots"]=lots;
            auto sales=next.value("sales").toArray();
            quote["items"]=items;quote["id"]=op;quote["reference"]="POS-"+QString::number(sales.size()+1);
            quote["status"]="Paid";quote["channel"]="Retail POS";quote["payments"]=input["payments"];
            quote["cashier"]=str("operator");quote["cashier_id"]=str("actor");quote["customer"]=input["phone"];
            quote["customer_id"]=input["customer_id"];quote["seller"]=tenant;
            quote["created_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            auto error=assignSale(next,input,quote,sales,credit);
            if(!error.isEmpty()){reject(error);return;}
            sales.prepend(quote);next["sales"]=sales;result["reference"]=quote["reference"];
        }else {reject("This action is unavailable in this Local build. No data was sent.");return;}
        if(!op.isEmpty()){
            auto operations=next["operations"].toObject();operations[op]=result;next["operations"]=operations;
        }
        if(!storeDevice(next)){reject("Cannot save. Refresh and check storage. The original data was preserved.");return;}
        done(result);
    }
