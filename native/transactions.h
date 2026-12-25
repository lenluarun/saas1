    void finishForm(QBoxLayout *box,QString caption="Back"){
        button(box,caption,[this]{showPage(page);});
        scroll->setWidget(shell->parentWidget());
    }
    void copyLink(QBoxLayout *box,QString caption,QString kind,QString id,QString prefix){
        button(box,caption,[=]{
            api("/tokens/"+kind+"/"+QUrl::toPercentEncoding(id),{},[=](QJsonValue v){
                QApplication::clipboard()->setText(origin+prefix+v["token"].toString());
                notice("Private link copied.");
            });
        });
    }
    void findReceipt(){
        auto *box=reset(true);
        label(box,"Find receipt","brand");
        auto *code=field(box,"Invoice number or receipt QR");
        code->setMaxLength(3000);cameraButton(box,code);
        auto *find=button(box,"Find receipt",[=]{
            api("/register/receipt",{{"code",code->text().trimmed()}},[this](QJsonValue sale){
                receipt(sale.toObject());
            });
        },"primary");
        connect(code,&QLineEdit::returnPressed,find,&QPushButton::click);
        finishForm(box);
    }
    void receipt(Obj sale){
        auto *box=reset(true);
        auto id=text(sale,"id");
        label(box,text(sale,"reference"),"brand");
        label(box,date(text(sale,"created_at"))+" · "+text(sale,"status"),"muted");
        label(box,text(sale,"customer")+" · "+text(sale,"cashier"));
        for(QJsonValue line:sale["items"].toArray())
            label(box,line["name"].toString()+" × "+number(line["qty"].toDouble())+" · "+money(line["total"].toDouble()));
        label(box,"Tax · "+money(sale["tax"].toDouble()));
        label(box,"Total · "+money(sale["total"].toDouble()),"brand");
        for(QJsonValue pay:sale["payments"].toArray())label(box,pay["method"].toString()+" · "+money(pay["amount"].toDouble()));
        for(QJsonValue credit:sale["credits"].toArray())label(box,credit["reference"].toString()+" · −"+money(credit["total"].toDouble()));
        auto *paper=new QComboBox;paper->addItems({"80mm","58mm","A4"});paper->setAccessibleName("Paper width");box->addWidget(paper);
        auto *formats=row(box);
        button(formats,"Save PDF",[=]{exportReceipt(sale,paper->currentText(),false);});
        button(formats,"ESC/POS",[=]{exportReceipt(sale,paper->currentText(),true);});
#ifdef Q_OS_WIN
        auto *queues=new QComboBox;
        queues->setAccessibleName("ESC/POS printer");
        queues->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        queues->addItem("Select an ESC/POS printer");
        queues->addItems(thermalQueues());box->addWidget(queues);
        button(box,"Print thermal receipt",[=]{
            if(!queues->currentIndex()){notice("Choose a compatible Windows printer.");return;}
            exportReceipt(sale,paper->currentText(),true,queues->currentText());
        });
#endif
        copyLink(box,"Copy receipt link","receipt",id,"/r/");
        for(QString channel:{"Email","WhatsApp"}){
            if(!data.value("integrations")[channel].toBool())continue;
            auto *to=field(box,channel=="Email"?"Email address":"WhatsApp number with country code");
            auto request=uuid();
            button(box,"Send by "+channel,[=]{
                action(channel=="Email"?"emailReceipt":"whatsappReceipt",
                   {{"id",id},{"to",to->text().trimmed()},{"width","A4"}},request,"Receipt queued.");
            });
        }
        if(screens().contains("sale") && sale["channel"]=="Retail POS" && sale["status"]!="Refunded"
            && (str("role")=="owner"||str("role")=="cashier"))
            button(box,"Return items",[=]{returns(sale);});
        finishForm(box);
    }
    void returns(Obj sale){
        auto *box=reset(true);label(box,"Return items","brand");
        QMap<QString,QLineEdit*> lines;
        for(QJsonValue item:sale["items"].toArray()){
            auto key=item["product_id"].toString();
            qint64 available=qRound64(item["qty"].toDouble()*1000);
            for(QJsonValue note:sale["credits"].toArray())
                for(QJsonValue line:note["items"].toArray())
                    if(line["product_id"]==key)available-=qRound64(line["qty"].toDouble()*1000);
            if(available>0)lines[key]=field(box,item["name"].toString()+" · "+number(available/1000.)+" available","0");
        }
        button(box,"Review refund",[=]{
            Arr items;
            for(auto it=lines.cbegin();it!=lines.cend();++it){
                bool valid=false;auto qty=it.value()->text().toDouble(&valid);
                if(!valid||!std::isfinite(qty)||qty<0){notice("Check the return quantities.");return;}
                if(qty>0)items.append(Obj{{"product_id",it.key()},{"qty",qty}});
            }
            if(items.isEmpty()){notice("Enter a quantity to return.");return;}
            Obj request{{"id",sale["id"]},{"items",items}};
            api("/native/return-quote",request,[=](QJsonValue quote){
                auto *confirm=reset(true);label(confirm,"Confirm refund","brand");
                label(confirm,text(sale,"reference")+" · "+money(quote["total"].toDouble()));
                for(QJsonValue pay:quote["payments"].toArray())
                    label(confirm,pay["method"].toString()+" · "+money(pay["amount"].toDouble()));
                label(confirm,"Refund the amounts shown. Returned items will await put away in the original batches.","muted");
                auto key=uuid();
                button(confirm,"Confirm refund",[=]{
                    auto payload=request;payload["amount"]=quote["total"];payload["revision"]=quote["revision"];payload["confirmed"]=true;
                    action("returnItems",payload,key,"Return recorded.");
                },"primary");
                button(confirm,"Cancel",[=]{receipt(sale);});scroll->setWidget(shell->parentWidget());
            });
        },"primary");
        finishForm(box,"Cancel");
    }
    void recordDetails(Obj item){
        auto *box=reset(true);
        auto id=text(item,"id");
        if(page=="orders"){
            label(box,text(item,"reference"),"brand");
            label(box,text(item,"customer")+" · "+text(item,"address"));
            label(box,text(item,"status")+" · "+text(item,"tracking"),"muted");
            for(QJsonValue line:item["items"].toArray()){
                auto key=line["product_id"].toString();
                for(QJsonValue p:data["products"].toArray())if(p["id"]==key)
                    label(box,p["name"].toString()+" · "+number(item.value("packed")[key].toInt())+
                              " / "+number(line["qty"].toDouble())+" packed");
            }
            copyLink(box,"Copy tracking link","order",id,"/track/");
        }else{
            label(box,text(item,"name"),"brand");label(box,text(item,"phone"));label(box,text(item,"email"));
            label(box,number(item["points"].toDouble())+" points · "+money(item["wallet"].toDouble())+" store credit");
            for(QJsonValue sale:data["sales"].toArray())if(sale["customer_id"]==id)
                button(box,sale["reference"].toString(),[=]{receipt(sale.toObject());});
        }
        finishForm(box);
    }
    void eventPass(Obj event){
        auto *box=reset(true);label(box,text(event,"name"),"brand");
        label(box,text(event,"venue")+" · "+date(text(event,"starts_at")));
        if(str("role")=="gate"){
            button(box,"Gate scanner",[this]{showPage("checkin");});finishForm(box);return;
        }
        auto *holder=field(box,"Ticket holder");
        auto *tier=new QComboBox;tier->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        for(QJsonValue pass:event["tiers"].toArray())tier->addItem(pass["name"].toString()+" · "+money(pass["price"].toDouble()),pass["name"].toString());
        box->addWidget(tier);
        QList<std::function<QString()>> answers;
        for(QJsonValue q:event["questions"].toArray()){
            auto caption=q["label"].toString()+(q["required"].toBool()?" *":"");
            if(q["type"]=="select"){
                label(box,caption);auto *choice=new QComboBox;choice->addItem("");choice->addItems(strings(q["options"]));
                choice->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
                box->addWidget(choice);answers.append([=]{return choice->currentText();});
            }else{
                auto *answer=field(box,caption);answer->setMaxLength(q["type"]=="textarea"?500:150);
                answers.append([=]{return answer->text();});
            }
        }
        label(box,"Payment");
        auto *method=new QComboBox;method->addItems({"Complimentary","Cash","Card","UPI","Wallet"});box->addWidget(method);
        auto *confirmed=new QCheckBox("I verified payment");box->addWidget(confirmed);
        auto key=uuid();
        button(box,"Issue pass",[=]{
            if(method->currentIndex()>0&&!confirmed->isChecked()){notice("Verify payment first.");return;}
            Arr values;for(const auto &get:answers)values.append(get().trimmed());
            Obj input{{"event_id",event["id"]},{"tier",tier->currentData().toString()},{"holder",holder->text()},
                      {"answers",values},{"payment",method->currentText()},{"delivery","Download"}};
            api("/action/issue",{{"actor",str("actor")},{"tenant",str("tenant")},{"id",key},{"input",input}},[=](QJsonValue result){
                auto *pass=reset(true);label(pass,"Pass issued","brand");label(pass,result["number"].toString());
                label(pass,result["tier"].toString()+" · Admit "+number(result["admit"].toInt()));
                button(pass,"Copy private pass link",[=]{QApplication::clipboard()->setText(origin+"/pass/"+result["token"].toString());notice("Pass link copied.");});
                button(pass,"Done",[this]{sync();});scroll->setWidget(shell->parentWidget());
            });
        },"primary");
        finishForm(box);
    }
