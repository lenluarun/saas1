    // Forms are delivered only with their authorized module. Adapters provide
    // native input controls for the same payloads used by /api/action.
    void packageForm(Obj form){
        QString kind=text(form,"action");
        if(!QStringList{"product","newOrder","customer","event"}.contains(kind))return;
        auto *box=reset(true);
        label(box,text(form,"title"),"brand");
        using Read=std::function<QJsonValue()>;
        QMap<QString,Read> inputs;
        for(QJsonValue def:form["fields"].toArray()){
            Arr spec=def.toArray();
            auto name=spec.at(0).toString(),caption=spec.at(1).toString(),type=spec.at(2).toString();
            if(type=="line"){
                auto *product=productPicker(box);
                auto *q=quantity(box);
                inputs[name]=[=]{return Arr{Obj{{"product_id",product->currentData().value<Obj>()["id"]},{"qty",q->text().toDouble()}}};};
            }else if(type=="date"){
                label(box,caption);
                auto *time=new QDateTimeEdit(QDateTime::currentDateTime().addDays(1).addSecs(name=="starts_at"?0:3600));
                time->setDisplayFormat("dd MMM yyyy HH:mm");box->addWidget(time);
                inputs[name]=[=]{return time->dateTime().toUTC().toString(Qt::ISODate);};
            }else if(type=="tier"){
                auto *tier=field(box,"Pass name","General admission");
                auto *capacity=field(box,"Capacity");
                auto *price=field(box,"Price (₹)","0");
                inputs[name]=[=]()->QJsonValue{
                    bool ok=false;double cost=price->text().toDouble(&ok);
                    if(!ok)return {};
                    return Arr{Obj{{"name",tier->text()},{"price",qRound(cost*100)},{"capacity",capacity->text().toInt()},{"group",1}}};
                };
            }else if(type=="unit"){
                label(box,caption);auto *unit=new QComboBox;unit->addItems({"ea","kg"});box->addWidget(unit);
                inputs[name]=[=]{return unit->currentText();};
            }else{
                auto *input=field(box,caption,spec.at(3).toString());
                inputs[name]=[=]()->QJsonValue{
                    if(type!="number"&&type!="paise")return input->text().trimmed();
                    bool ok=false;double num=input->text().toDouble(&ok);
                    if(!ok||!std::isfinite(num)||num<0)return {};
                    return type=="paise"?std::round(num*100):num;
                };
            }
        }
        auto id=uuid();
        button(box,text(form,"title"),[=]{
            Obj payload=form["defaults"].toObject();
            for(auto it=inputs.begin();it!=inputs.end();++it){
                auto value=it.value()();
                if(value.isNull()){notice("Check "+it.key());return;}
                payload[it.key()]=value;
            }
            action(kind,payload,id,text(form,"success"));
        },"primary");
        button(box,"Cancel",[this]{showPage(page);});
        scroll->setWidget(shell->parentWidget());
    }
    void googleSetup(QBoxLayout *box){
        Obj tools;
        for(QJsonValue core:packages)if(core["id"]=="google")tools=core.toObject();
        if(tools.isEmpty())return;
        auto *name=field(box,"Account label");
        auto *mail=new QCheckBox("Sheets and email");box->addWidget(mail);
        auto *password=field(box,"Confirm your password");password->setEchoMode(QLineEdit::Password);
        button(box,"Generate private script",[=]{
            QFile source(mail->isChecked()?":/modules/google/mail.gs":":/modules/google/sheets.gs");
            if(!source.open(QFile::ReadOnly)){notice("Refresh the Google Workspace package.");return;}
            const auto templateText=QString::fromUtf8(source.readAll());
            Obj input{{"action","connect"},{"label",name->text().trimmed()},{"password",password->text()},{"mail",mail->isChecked()}};
            password->clear();
            api("/workspace",input,[=](QJsonValue result){
                auto script=templateText;
                auto key=result["key"].toString();
                if(!QRegularExpression("^[0-9a-fA-F]{64}$").match(key).hasMatch()){notice("Setup key unavailable.");return;}
                script.replace("__BM_ORIGIN__",origin).replace("__BM_ONE_TIME_KEY__",key);
                auto *pane=reset(true);
                label(pane,"Private script","brand");
                label(pane,"Paste into a private Google Apps Script project. Run installLenlu within 15 minutes. Never share this script.");
                auto *view=new QPlainTextEdit(script);view->setReadOnly(true);view->setMinimumHeight(200);pane->addWidget(view);
                button(pane,"Copy script",[=]{QApplication::clipboard()->setText(script);notice("Copied. Keep the script private.");},"primary");
                button(pane,"Done",[this]{showPage("google");});
                scroll->setWidget(shell->parentWidget());
            });
        },"primary");
    }
    void globalSearch(QString term){
        auto *box=reset(true);label(box,"Search","brand");
        auto *query=field(box,"Search anything...",term);
        auto *list=new QListWidget;list->setMinimumHeight(280);box->addWidget(list);
        auto fill=[=](QString word){
            list->clear();
            auto add=[&](QString title,QString id){
                if(title.contains(word,Qt::CaseInsensitive)){
                    auto *row=new QListWidgetItem(title,list);
                    row->setData(Qt::UserRole,id);
                }
            };
            for(auto id:screens())add(titles[id],id);
            if(screens().contains("inventory"))for(QJsonValue p:data["products"].toArray())
                add(p["name"].toString()+" · "+p["sku"].toString(),"inventory");
            if(screens().contains("customers"))for(QJsonValue c:data["customers"].toArray())add(c["name"].toString(),"customers");
        };
        fill(term);connect(query,&QLineEdit::textChanged,list,fill);
        connect(list,&QListWidget::itemClicked,this,[=](QListWidgetItem *r){showPage(r->data(Qt::UserRole).toString());});
        button(box,"Close",[this]{showPage(page);});scroll->setWidget(shell->parentWidget());
    }
    void alerts(){
        auto *box=reset(true);label(box,"Notifications","brand");
        label(box,"Inventory alerts","muted");int count=0;
        for(QJsonValue p:data["products"].toArray())if(p["stock"].toDouble()<=p["reorder"].toDouble()){
            label(box,p["name"].toString()+" · "+qty(p.toObject())+" left");count++;
        }
        if(!count)label(box,"Stock levels are healthy.");
        button(box,"Close",[this]{showPage(page);});scroll->setWidget(shell->parentWidget());
    }
    void toolsPage(){
        if(page=="scanner"){
            auto *box=card(body);
            if(screens().contains("sale"))button(box,"Scan barcode or search products",[this]{showPage("sale");});
            if(screens().contains("checkin"))button(box,"Event entry",[this]{showPage("checkin");});
            if(screens().contains("pack"))button(box,"Pack an order",[this]{showPage("pack");});
            return;
        }
        if(page=="bookings"||page=="bills"){
            auto *box=card(body,page=="bills"?"Saved bills":"Bookings");
            if(page=="bills")button(actions,"New bill",[this]{billForm();},"primary");
            api("/studio/"+page,{},[=](QJsonValue rows){
                if(rows.toArray().isEmpty())label(box,"No records yet.","muted");
                for(QJsonValue v:rows.toArray()){
                    auto *r=row(box);
                    label(r,page=="bills"?v["reference"].toString()+" · "+v["document"]["customer"].toString():
                        v["name"].toString()+" · "+v["buyer"].toString()+" · "+v["state"].toString());
                    r->addStretch();label(r,money(v["total"].toDouble()));
                    if(page=="bills")button(r,"Copy link",[=]{QApplication::clipboard()->setText(origin+"/bill/"+v["token"].toString());notice("Bill link copied.");});
                }
            });return;
        }
        auto t=data.value("tenant").toObject(),brand=t["brand"].toObject();
        if(page=="studio"){
            auto *box=card(body,"Receipt studio");
            auto invoice=brand["invoice"].toObject();
            auto *legal=field(box,"Legal name",text(invoice,"legal"));
            auto *cin=field(box,"CIN",text(invoice,"cin"));cin->setMaxLength(45);
            auto *fssai=field(box,"FSSAI",text(invoice,"fssai"));fssai->setMaxLength(45);
            auto *place=field(box,"Place of supply",text(invoice,"place"));
            auto *store=field(box,"Store code",text(invoice,"store"));store->setMaxLength(40);
            auto *pos=field(box,"POS ID",text(invoice,"pos"));pos->setMaxLength(40);
            auto *support=field(box,"Support",text(invoice,"support"));
            auto *terms=field(box,"Terms",text(invoice,"terms"));terms->setMaxLength(700);terms->setText(text(invoice,"terms"));
            if(!invoice.contains("fields"))invoice["fields"]=account["invoiceFields"];
            button(box,"Save receipt",[=]()mutable{
                invoice["cin"]=cin->text();invoice["fssai"]=fssai->text();
                invoice["store"]=store->text();invoice["pos"]=pos->text();
                invoice["legal"]=legal->text();invoice["place"]=place->text();
                invoice["support"]=support->text();invoice["terms"]=terms->text();brand["invoice"]=invoice;
                saveBrand(str("name"),brand);
            },"primary");
            return;
        }
        auto *box=card(body,"Workspace branding");
        auto *name=field(box,"Business name",str("name"));
        QMap<QString,QLineEdit*> edits;
        for(auto spec:QStringList{"couponCode|Register coupon code","couponPercent|Coupon discount (%)","logo|Logo URL","primary|Primary color","secondary|Secondary color","address|Business address","taxId|Tax registration number","upi|Merchant UPI ID","footer|Receipt footer"}){
            auto bits=spec.split("|");auto k=bits.first();
            edits[k]=field(box,bits.last(),brand[k].toVariant().toString());
        }
        button(box,"Save changes",[=]()mutable{
            for(auto it=edits.begin();it!=edits.end();++it)brand[it.key()]=it.value()->text().trimmed();
            saveBrand(name->text(),brand);
        },"primary");
        auto *team=card(body,"Team");
        for(QJsonValue member:data["staff"].toArray())label(team,member["name"].toString()+" · "+member["role"].toString());
        button(team,"Add staff",[this]{staffForm();});
        auto *options=card(body,"Workspace settings");
        button(options,"Account security",[this]{accountSecurity();});
        if(screens().contains("google"))button(options,"Google Workspace",[this]{showPage("google");});
        if(owner())setupLink(options);
        button(options,"My subscription",[this]{showPage("plan");});
    }
    void saveBrand(QString name,Obj brand){
        if(!brand.contains("template"))brand["template"]=data["template"];
        api("/settings",{{"name",name},{"brand",brand}},[this](QJsonValue){feedback="Settings saved.";sync();});
    }
    void billForm(){
        auto *box=reset(true);label(box,"Bill generator","brand");
        auto *who=field(box,"Customer");
        auto *address=field(box,"Address");
        auto *item=field(box,"Description");
        auto *units=quantity(box);auto *rate=field(box,"Unit price (₹)");auto *tax=field(box,"Tax (%)","0");
        auto *due=field(box,"Due date",QDate::currentDate().toString(Qt::ISODate));
        auto *notes=field(box,"Notes");
        button(box,"Save bill",[=]{
            bool ok=false;double price=rate->text().toDouble(&ok);
            if(!ok||price<0||price>1000000){notice("Check the price.");return;}
            Obj line{{"label",item->text()},{"quantity",units->text().toDouble()},{"price",qRound(price*100)},{"tax",tax->text().toDouble()}};
            Obj doc{{"title","Invoice"},{"customer",who->text()},{"address",address->text()},{"date",QDate::currentDate().toString(Qt::ISODate)},
                {"due",due->text()},{"currency","INR"},{"template","Grid"},{"notes",notes->text()},{"payment",""},{"items",Arr{line}}};
            api("/studio/bills",{{"document",doc},{"version",0}},[this](QJsonValue v){
                feedback="Saved "+v["reference"].toString();showPage("bills");
            });
        },"primary");
        button(box,"Cancel",[this]{showPage("bills");});scroll->setWidget(shell->parentWidget());
    }
