    QString deviceOrder(Obj &state,QString path,Obj input,QString op,Obj &result){
        auto products=state["products"].toArray(),orders=state["orders"].toArray(),lots=loadedLots;
        if(path=="/action/newOrder"){
            if(!screens().contains("orders")||(!owner()&&str("role")!="manager"))return "Order creation unavailable.";
            auto lines=input["items"].toArray();QSet<QString> seen;
            if(lines.isEmpty()||lines.size()>300||text(input,"address").trimmed().isEmpty()||
               text(input,"customer").trimmed().isEmpty())return "Check the customer, address and order lines.";
            for(QJsonValue line:lines){
                auto id=line["product_id"].toString();
                if(indexOfId(products,id)<0||seen.contains(id)||!validQty(line["qty"].toDouble(),"ea"))return "Check product and whole units.";
                seen.insert(id);
            }
            auto ref="ORD-"+op.left(6).toUpper();auto tracking="TM"+op.left(8).toUpper();
            for(QJsonValue o:orders)if(o["reference"]==ref||o["tracking"]==tracking)return "Reopen this order form.";
            orders.prepend(Obj{{"id",op},{"reference",ref},{"tracking",tracking},{"customer",input["customer"]},
                {"address",input["address"]},{"items",lines},{"status","Pending"},{"packed",Obj{}}});
            state["orders"]=orders;result["reference"]=ref;return {};
        }
        if(!screens().contains("pack")||(!owner()&&str("role")!="manager"&&str("role")!="packer"))return "Packing unavailable.";
        int i=-1,at=-1;
        for(int j=0;j<orders.size();++j)if(orders.at(j)["tracking"]==input["tracking"])i=j;
        if(i<0||orders.at(i)["status"]=="Ready for dispatch")return "Tracking number unavailable or order already packed.";
        for(int j=0;j<products.size();++j)
            if(products.at(j)["barcode"]==input["code"]||products.at(j)["sku"]==input["code"])at=j;
        if(at<0||text(input,"code").isEmpty())return "Unknown product.";
        auto p=products.at(at).toObject(),order=orders.at(i).toObject(),packed=order["packed"].toObject();
        auto id=text(p,"id");bool found=false,complete=true;
        for(QJsonValue line:order["items"].toArray()){
            auto key=line["product_id"].toString();
            if(key==id){
                if(packed[key].toInt()>=line["qty"].toInt())return "Quantity already packed.";
                packed[key]=packed[key].toInt()+1;found=true;
            }
            if(packed[key]!=line["qty"])complete=false;
        }
        Arr taken;
        if(!found||units(p["stock"].toDouble())<1000||!takeStock(lots,id,1000,taken,true))return "Check order item and unexpired stock.";
        p["stock"]=(units(p["stock"].toDouble())-1000)/1000.;products[at]=p;
        order["packed"]=packed;order["status"]=complete?"Ready for dispatch":"Packing";orders[i]=order;
        state["lots"]=lots;state["products"]=products;state["orders"]=orders;
        result={{"done",complete},{"order",order["reference"]}};return {};
    }
    Obj localPass(Obj &next,Obj input,bool admit){
        auto passes=next.value("passes").toArray(),events=next.value("events").toArray();
        for(int i=0;i<passes.size();++i){
            auto p=passes.at(i).toObject();
            if(p["number"]!=input["token"]||(!text(input,"event_id").isEmpty()&&p["event_id"]!=input["event_id"]))continue;
            int e=indexOfId(events,p["event_id"]);
            if(e<0||events.at(e)["deleted_at"].isString()||(!str("assignedEvent").isEmpty()&&str("assignedEvent")!=p["event_id"]))break;
            if(p["checked_at"].isString())return {{"status","duplicate"},{"gate",p["gate"]}};
            if(admit){
                if(text(input,"gate").trimmed().isEmpty())break;
                p["checked_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);p["gate"]=input["gate"];
                passes[i]=p;next["passes"]=passes;return {{"status","valid"}};
            }
            p["status"]="review";return p;
        }
        return {{"status","invalid"}};
    }
    QString deviceEvent(Obj &next,QString path,Obj input,QString id,Obj &result){
        if(!screens().contains("bookings")||!screens().contains("events")||(!owner()&&str("role")!="manager"))return "Event management unavailable.";
        auto events=next.value("events").toArray();auto now=QDateTime::currentDateTimeUtc();
        if(path=="/action/event"){
            auto start=QDateTime::fromString(text(input,"starts_at"),Qt::ISODate);
            auto end=QDateTime::fromString(text(input,"ends_at"),Qt::ISODate);
            auto tiers=input["tiers"].toArray();QSet<QString> names;
            if(!start.isValid()||!end.isValid()||end<=start||end<=now||text(input,"name").trimmed().isEmpty()||
               text(input,"venue").trimmed().isEmpty()||tiers.isEmpty()||tiers.size()>30||input["publish"].toBool())
                return "Check private event, venue, dates and tiers.";
            for(QJsonValue tier:tiers){
                auto name=tier["name"].toString().trimmed();
                if(name.isEmpty()||names.contains(name)||tier["group"].toInt()<1||tier["capacity"].toInt()<tier["group"].toInt()||
                   tier["price"].toInt(-1)<0)return "Check tier names, prices and capacity.";
                names.insert(name);
            }
            input["id"]=id;input["published"]=false;events.prepend(input);next["events"]=events;return {};
        }
        int at=indexOfId(events,input["event_id"]);if(at<0)return "Event unavailable.";
        auto event=events.at(at).toObject();
        if(path=="/action/deleteEvent"||path=="/action/restoreEvent"){
            bool remove=path=="/action/deleteEvent";
            if(remove==event["deleted_at"].isString())return "Reload this event.";
            if(remove)event["deleted_at"]=now.toString(Qt::ISODateWithMs);else event.remove("deleted_at");
            event["published"]=false;events[at]=event;next["events"]=events;return {};
        }
        auto method=text(input,"payment");auto holder=text(input,"holder").trimmed();
        if(event["deleted_at"].isString()||holder.isEmpty()||QDateTime::fromString(text(event,"ends_at"),Qt::ISODate)<=now||
           !QStringList{"Complimentary","Cash","Card","UPI","Wallet"}.contains(method))return "Check ticket holder, event and payment.";
        auto passes=next.value("passes").toArray(),bookings=next.value("bookings").toArray();
        Obj tier;
        for(QJsonValue t:event["tiers"].toArray())if(t["name"]==input["tier"])tier=t.toObject();
        if(tier.isEmpty())return "Choose a pass tier.";
        int left=tier["capacity"].toInt(),size=tier["group"].toInt();
        for(QJsonValue pass:passes)if(pass["event_id"]==event["id"]&&pass["tier"]==tier["name"])left-=pass["admit"].toInt();
        if(left<size)return "Tier is sold out.";
        auto values=input["answers"].toArray(),questions=event["questions"].toArray();Arr answers;
        if(values.size()!=questions.size())return "Review answers.";
        for(int i=0;i<values.size();++i){
            auto q=questions.at(i);auto answer=values.at(i).toString().trimmed();
            if((q["required"].toBool()&&answer.isEmpty())||(!answer.isEmpty()&&q["type"]=="select"&&!q["options"].toArray().contains(answer)))
                return "Check the ticket answers.";
            answers.append(Obj{{"label",q["label"]},{"value",answer}});
        }
        auto code="PASS-"+uuid().remove('-').toUpper();auto amount=method=="Complimentary"?0:tier["price"].toInt();
        auto stamp=now.toString(Qt::ISODateWithMs);
        result={{"id",id},{"event_id",event["id"]},{"holder",holder},{"tier",tier["name"]},{"admit",size},{"answers",answers},{"number",code}};
        passes.append(result);next["passes"]=passes;
        bookings.prepend(Obj{{"id",id},{"event_id",event["id"]},{"name",event["name"]},{"buyer",holder},{"tier",tier["name"]},
            {"quantity",1},{"total",amount},{"provider",method},{"state","Issued"},{"number",code},{"created_at",stamp}});
        next["bookings"]=bookings;
        if(amount){
            auto sales=next.value("sales").toArray();
            sales.prepend(Obj{{"id",id},{"reference","EV-"+id.left(8).toUpper()},{"channel","Events"},{"customer",holder},
                {"cashier",str("operator")},{"cashier_id",str("actor")},{"created_at",stamp},{"status","Paid"},{"total",amount},
                {"subtotal",amount},{"tax",0},{"seller",next["tenant"]},{"payments",Arr{Obj{{"method",method},{"amount",amount}}}},
                {"items",Arr{Obj{{"name",tier["name"]},{"price",amount},{"qty",1},{"total",amount}}}}});
            next["sales"]=sales;
        }
        return {};
    }
