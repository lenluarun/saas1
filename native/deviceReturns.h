    static QString memberPhone(QString phone){
        auto digits=QString(phone).remove(QRegularExpression("[^0-9]"));
        if(digits.size()==10&&!phone.startsWith("+"))digits.prepend("91");
        if(digits.size()==11&&digits.startsWith("0"))digits="91"+digits.mid(1);
        return QRegularExpression("^[1-9][0-9]{6,14}$").match(digits).hasMatch()?"+"+digits:QString();
    }
    QString assignSale(Obj &next,Obj input,Obj &sale,Arr &sales,qint64 credit){
        auto customers=next.value("customers").toArray();
        int i=indexOfId(customers,input["customer_id"]);
        if(i<0&&input["customer_id"].isString())return "Customer unavailable.";
        if(!text(input,"phone").isEmpty()){
            auto phone=memberPhone(text(input,"phone"));
            if(phone.isEmpty()||(i>=0&&memberPhone(customers.at(i)["phone"].toString())!=phone))
                return "Check the customer and mobile number.";
            if(i<0)for(int j=0;j<customers.size();++j)
                if(memberPhone(customers.at(j)["phone"].toString())==phone){i=j;break;}
            if(i<0){
                i=customers.size();customers.append(Obj{{"id",uuid()},{"phone",phone},
                    {"name",input["name"].toString("Member "+phone.right(4))},{"email",input["email"].toString()}});
            }
        }
        if(i>=0){
            auto c=customers.at(i).toObject();
            if(c["archived_at"].isString()||credit>c["wallet"].toInteger())return "Check available customer credit.";
            auto earned=sale["total"].toInteger()/100;
            c["points"]=c["points"].toInteger()+earned;c["wallet"]=c["wallet"].toInteger()-credit;
            sale["customer_id"]=c["id"];sale["customer"]=c["name"];sale["points"]=earned;
            sale["details"]=Obj{{"balance",c["points"]},{"mobile","******"+text(c,"phone").right(4)}};
            customers[i]=c;next["customers"]=customers;
        }else if(credit)return "Select a customer with store credit.";
        auto details=sale["details"].toObject();
        for(QString key:{"address","gstin","qr"})details[key]=input.value(key);
        sale["details"]=details;sale["coupon"]=input.value("coupon");
        if(input.contains("exchange")){
            auto link=input["exchange"].toObject();
            auto j=indexOfId(sales,link["id"]);bool applied=false;
            if(j>=0&&(owner()||str("role")=="cashier")){
                auto original=sales.at(j).toObject();auto notes=original["credits"].toArray();
                if(text(original,"customer_id")!=text(sale,"customer_id"))return "Select the same customer as the credit note.";
                if(!owner()&&original["cashier_id"]!=str("actor"))return "Choose your own receipt.";
                for(int k=0;k<notes.size();++k){
                    auto note=notes.at(k).toObject();
                    if(note["reference"]!=link["reference"]||note["replacement"].isString())continue;
                    note["replacement"]=sale["reference"];sale["replacementFor"]=note["reference"];applied=true;
                    notes[k]=note;original["credits"]=notes;sales[j]=original;break;
                }
            }
            if(!applied)return "Choose an unused exchange credit note.";
        }
        return {};
    }
    // Exact cumulative rounding as in shared/returns.ts. All operands are checked
    // below against the device transaction limits before multiplication.
    static qint64 shareOf(qint64 amount,qint64 part,qint64 whole){
        return whole?(amount*part+whole/2)/whole:0;
    }
    Obj deviceReturn(Obj &next,Obj request,bool confirm){
        auto sales=next.value("sales").toArray(),products=next.value("products").toArray(),lots=next.value("lots").toArray();
        int index=indexOfId(sales,request["id"]);if(index<0)return {};
        auto sale=sales.at(index).toObject();auto notes=sale["credits"].toArray();auto selected=request["items"].toArray();
        auto gross=sale["total"].toInteger(),refunded=sale["refundTotal"].toInteger();
        if(gross<=0||gross>2147483647||refunded<0||refunded>gross||sale["status"]=="Refunded"||
           sale["channel"]!="Retail POS"||(!owner()&&sale["cashier_id"]!=str("actor"))||
           selected.isEmpty()||selected.size()>300)return {};
        QMap<QString,qint64> prior,balances;
        for(QJsonValue pay:sale["payments"].toArray())balances[pay["method"].toString()]+=pay["amount"].toInteger();
        for(QJsonValue note:notes){
            for(QJsonValue line:note["items"].toArray())prior[line["product_id"].toString()]+=units(line["qty"].toDouble());
            for(QJsonValue pay:note["payments"].toArray())balances[pay["method"].toString()]-=pay["amount"].toInteger();
        }
        Arr items,payments;QSet<QString> seen;
        qint64 total=0,tax=0,discount=0;
        for(QJsonValue line:selected){
            auto id=line["product_id"].toString();
            if(id.isEmpty()||seen.contains(id))return {};
            seen.insert(id);
            Obj original;
            for(QJsonValue l:sale["items"].toArray())if(l["product_id"]==id){original=l.toObject();break;}
            int at=indexOfId(products,id);if(at<0||original.isEmpty())return {};
            auto p=products.at(at).toObject();auto n=line["qty"].toDouble();
            if(!validQty(n,text(p,"unit")))return {};
            auto whole=units(original["qty"].toDouble()),before=prior[id],after=before+units(n);
            if(after>whole||whole>100000000||before<0||original["discount"].toInteger()>2147483647)return {};
            auto part=[=](qint64 value){return shareOf(value,after,whole)-shareOf(value,before,whole);};
            auto vat=original["tax_amount"].toInteger();
            auto amount=part(original["total"].toInteger()-vat)+part(vat),saving=part(original["discount"].toInteger());
            items.append(Obj{{"product_id",id},{"qty",n},{"tax",part(vat)},{"total",amount},{"discount",saving}});
            total+=amount;tax+=part(vat);discount+=saving;prior[id]=after;
            qint64 cursor=0;
            for(QJsonValue allocation:original["lots"].toArray()){
                auto end=cursor+units(allocation["qty"].toDouble());
                auto count=qMin(end,after)-qMax(cursor,before);cursor=end;if(count<=0)continue;
                int k=indexOfId(lots,allocation["id"]);if(k<0||lots.at(k)["product_id"]!=id)return {};
                auto lot=lots.at(k).toObject();lot["quantity"]=(units(lot["quantity"].toDouble())+count)/1000.;lots[k]=lot;
            }
            if(cursor!=whole){
                // Older Local receipts predate lot accounting. Do not guess which existing bin sold them.
                if(cursor)return {};
                auto lot=openingLot(p,n);lot["batch"]="RETURN-"+text(sale,"reference");lots.append(lot);
            }
            auto stock=units(p["stock"].toDouble())+units(n);if(stock>1000000000)return {};
            p["stock"]=stock/1000.;products[at]=p;
        }
        bool full=true;
        for(QJsonValue l:sale["items"].toArray())if(prior[l["product_id"].toString()]!=units(l["qty"].toDouble()))full=false;
        qint64 paid=gross-refunded,due=total,wallet=0;
        if(total<0||total>paid)return {};
        for(auto it=balances.cbegin();it!=balances.cend();++it){
            if(it.value()<0||it.value()>paid)return {};
            auto amount=shareOf(it.value(),due,paid);paid-=it.value();due-=amount;
            if(it.key()=="Store credit")wallet=amount;
            if(amount)payments.append(Obj{{"method",it.key()},{"amount",amount}});
        }
        if(due||paid)return {};
        auto earned=sale["points"].toInteger();
        auto points=shareOf(earned,refunded+total,gross)-shareOf(earned,refunded,gross);
        Obj note{{"items",items},{"payments",payments},{"total",total},{"tax",tax},{"discount",discount},
                 {"points",points},{"revision",int(notes.size())}};
        if(!confirm)return note;
        if(request["revision"]!=note["revision"]||request["amount"]!=note["total"]||!request["confirmed"].toBool())return {};
        if(points||wallet){
            auto customers=next.value("customers").toArray();auto pos=indexOfId(customers,sale["customer_id"]);if(pos<0)return {};
            auto c=customers.at(pos).toObject();c["points"]=qMax<qint64>(0,c["points"].toInteger()-points);
            c["wallet"]=c["wallet"].toInteger()+wallet;customers[pos]=c;next["customers"]=customers;
        }
        note["reference"]="CN-"+text(sale,"reference")+"-"+QString::number(notes.size()+1);
        note["created_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
        note["processed_by"]=str("actor");notes.append(note);sale["credits"]=notes;
        sale["refundTotal"]=refunded+total;sale["status"]=full?"Refunded":"Partially refunded";sales[index]=sale;
        next["sales"]=sales;next["products"]=products;next["lots"]=lots;
        return {{"reference",note["reference"]}};
    }
