    using Reader=std::function<QJsonValue()>;
    // Each row owns its inputs. Removing a row removes its reader as well.
    Reader repeated(QBoxLayout *box,QString addLabel,Arr initial,int limit,
                    std::function<Reader(QBoxLayout*,Obj)> make){
        auto *rows=new QVBoxLayout;box->addLayout(rows);
        auto readers=std::make_shared<QMap<QWidget*,Reader>>();
        auto append=[=](Obj value){
            if(rows->count()>=limit){notice("Maximum "+number(limit)+" rows.");return;}
            auto *panel=new QWidget;rows->addWidget(panel);
            auto *v=new QVBoxLayout(panel);v->setContentsMargins(0,4,0,4);
            readers->insert(panel,make(v,value));
            button(v,"Remove",[=]{
                readers->remove(panel);rows->removeWidget(panel);
                panel->hide();panel->deleteLater();
            },"flat");
        };
        for(QJsonValue item:initial)append(item.toObject());
        button(box,addLabel,[=]{append({});});
        return [=]()->QJsonValue{
            Arr result;
            for(int i=0;i<rows->count();i++){
                auto item=readers->value(rows->itemAt(i)->widget())();
                if(!item.isObject())return {};
                result.append(item);
            }
            return result;
        };
    }
    static double decimal(QLineEdit *input,double max){
        bool valid=false;double n=input->text().trimmed().toDouble(&valid);
        return valid&&std::isfinite(n)&&n>=0&&n<=max?n:-1;
    }
    static double paiseValue(QLineEdit *input){
        auto n=decimal(input,21474836.47);
        return n>=0 && n==std::round(n*100)/100?std::round(n*100):-1;
    }
    Reader orderLines(QBoxLayout *box){
        return repeated(box,"Add another product",Arr{Obj{}},300,[this](QBoxLayout *row,Obj){
            auto *product=productPicker(row);
            auto *q=quantity(row);
            return [=]()->QJsonValue{
                auto n=decimal(q,100000);
                if(n<=0||n!=std::floor(n)||product->currentIndex()<0)return {};
                return Obj{{"product_id",product->currentData().value<Obj>()["id"]},{"qty",n}};
            };
        });
    }
    Reader eventTiers(QBoxLayout *box){
        return repeated(box,"Add pass tier",Arr{Obj{{"name","General admission"}}},30,[this](QBoxLayout *row,Obj item){
            auto *tier=field(row,"Pass name",text(item,"name"));
            auto *capacity=field(row,"Capacity");
            auto *group=field(row,"People per pass","1");
            auto *price=field(row,"Price (₹)","0");
            return [=]()->QJsonValue{
                double cost=paiseValue(price);
                int cap=capacity->text().toInt(),size=group->text().toInt();
                if(cost<0 || size<1 || cap<size || tier->text().trimmed().isEmpty())return {};
                return Obj{{"name",tier->text()},{"price",cost},{"capacity",cap},{"group",size}};
            };
        });
    }
    Reader eventQuestions(QBoxLayout *box){
        return repeated(box,"Add question",{},15,[this](QBoxLayout *row,Obj){
            auto *question=field(row,"Question");
            auto *type=new QComboBox;row->addWidget(type);
            type->addItems({"text","textarea","email","tel","number","date","select"});
            auto *required=new QCheckBox("Required");row->addWidget(required);
            auto *options=field(row,"Choices for select · separate with commas");
            options->setEnabled(false);
            connect(type,&QComboBox::currentTextChanged,options,[=](QString key){options->setEnabled(key=="select");});
            return [=]()->QJsonValue{
                if(question->text().trimmed().isEmpty())return {};
                Obj item{{"label",question->text()},{"type",type->currentText()},{"required",required->isChecked()}};
                if(type->currentText()=="select")
                    item["options"]=Arr::fromStringList(options->text().split(",",Qt::SkipEmptyParts));
                return item;
            };
        });
    }
    void billForm(const Obj bill={}){
        auto doc=bill["document"].toObject();
        auto *box=reset(true);label(box,bill.isEmpty()?"Bill generator":"Edit "+text(bill,"reference"),"brand");
        auto *title=field(box,"Title",doc["title"].toString("Invoice"));
        auto *who=field(box,"Customer",text(doc,"customer"));
        auto *address=field(box,"Address",text(doc,"address"));address->setMaxLength(500);address->setText(text(doc,"address"));
        auto *layout=new QComboBox;layout->addItems({"Grid","Ledger","Minimal"});
        layout->setCurrentText(doc["template"].toString("Grid"));box->addWidget(layout);
        auto today=QDate::currentDate().toString(Qt::ISODate);
        auto *issued=field(box,"Bill date",doc["date"].toString(today));
        auto *due=field(box,"Due date",doc["due"].toString(today));
        auto lines=repeated(box,"Add item",bill.isEmpty()?Arr{Obj{}}:doc["items"].toArray(),80,[this](QBoxLayout *v,Obj line){
            auto *item=field(v,"Description",text(line,"label"));
            auto *units=field(v,"Quantity",number(line["quantity"].toDouble(1)));
            auto *rate=field(v,"Unit price (₹)",line.contains("price")?rupees(line["price"].toDouble()):"");
            auto *tax=field(v,"Tax (%)",number(line["tax"].toDouble()));
            auto *discount=field(v,"Discount (%)",number(line["discount"].toDouble()));
            return [=]()->QJsonValue{
                double n=decimal(units,10000),cost=paiseValue(rate),vat=decimal(tax,100),off=decimal(discount,100);
                if(n<=0||cost<0||cost>100000000||vat<0||off<0||item->text().trimmed().isEmpty())return {};
                return Obj{{"label",item->text()},{"quantity",n},{"price",cost},{"tax",vat},{"discount",off}};
            };
        });
        auto *coupon=field(box,"Coupon",text(doc,"coupon"));
        auto *notes=field(box,"Notes");notes->setMaxLength(900);notes->setText(text(doc,"notes"));
        auto *payment=field(box,"Payment link");payment->setMaxLength(1200);payment->setText(text(doc,"payment"));
        auto *merchant=new QCheckBox("Use merchant UPI");box->addWidget(merchant);
        connect(merchant,&QCheckBox::toggled,payment,&QLineEdit::setDisabled);
        merchant->setChecked(doc["merchantUpi"].toBool());
        auto document=[=]()->Obj{
            auto items=lines().toArray();
            if(items.isEmpty())return {};
            return Obj{{"title",title->text()},{"customer",who->text()},{"address",address->text()},
                {"date",issued->text()},{"due",due->text()},{"currency","INR"},{"template",layout->currentText()},
                {"notes",notes->text()},{"payment",merchant->isChecked()?QString():payment->text()},
                {"merchantUpi",merchant->isChecked()},{"coupon",coupon->text()},{"items",items}};
        };
        auto draft=[=]()->Obj{
            auto docNow=document();
            if(docNow.isEmpty())return {};
            auto brand=data.value("tenant")["brand"].toObject();
            QString key=coupon->text().trimmed().toUpper();
            if(!key.isEmpty()&&key!=text(brand,"couponCode"))return {};
            return invoiceQuote(docNow,key.isEmpty()?0:brand["couponPercent"].toDouble());
        };
        auto *total=label(box,"","brand");
        auto *live=paperBrowser();
        live->setObjectName("invoiceDraft");
        live->setMaximumWidth(560);live->setFixedHeight(qBound(380,height()-78,760));
        live->setVisible(width()>=940);
        shell->insertWidget(2,live,100,Qt::AlignTop);
        auto *watch=new QTimer(total);
        auto refresh=[=,last=Obj{},first=true]()mutable{
            auto current=draft();
            if(!first&&current==last)return;
            first=false;last=current;
            total->setText(current.isEmpty()?"CHECK ITEMS AND COUPON":"TOTAL   "+money(current["total"].toDouble()));
            if(current.isEmpty())live->setPlainText("Invoice preview\n\nEnter the item description and price, then check any coupon. The invoice will update here.");
            else live->setHtml(paperHtml(current,"Invoice draft"));
        };
        refresh();
        connect(watch,&QTimer::timeout,total,refresh);
        watch->start(300);
        button(box,"Preview invoice",[=]{
            auto current=draft();
            if(current.isEmpty()){notice("Check the items and coupon before previewing.");return;}
            previewDocument(current,"Invoice draft","A4");
        });
        button(box,"Save bill",[=]{
            auto saved=document();
            if(saved.isEmpty()){notice("Check the description, quantity, price, discount and tax for each item.");return;}
            Obj payload{{"document",saved},{"version",bill["version"].toInt()}};
            if(!bill.isEmpty())payload["id"]=bill["id"];
            auto operation=uuid();payload["operation"]=operation;
            sendEdit("/studio/bills",payload,operation,"Saved");
        },"primary");
        finishForm(box,"Cancel");
    }
    void viewBill(const Obj bill){
        auto *box=reset(true);
        auto doc=bill["document"].toObject();
        label(box,text(bill,"reference"),"brand");
        label(box,text(doc,"customer")+" · "+text(doc,"date"));
        for(QJsonValue item:doc["items"].toArray())
            label(box,item["label"].toString()+" · "+number(item["quantity"].toDouble())+" × "+money(item["price"].toDouble()));
        label(box,money(bill["total"].toDouble())+(bill["paid_at"].isString()?" paid":" · due "+text(doc,"due")),"brand");
        button(box,"Preview invoice",[=]{
            auto summary=invoiceQuote(doc,doc["couponPercent"].toDouble());
            summary["reference"]=bill["reference"];summary["total"]=bill["total"];
            previewDocument(summary,bill["paid_at"].isString()?"Paid":"Payment due","A4");
        });
        auto token=QUrl::toPercentEncoding(text(bill,"token"));
        if(!token.isEmpty()){
            if(str("storage")=="site")button(box,"Copy link",[=]{QApplication::clipboard()->setText(origin+"/bill/"+token);notice("Bill link copied.");});
            button(box,"Save PDF",[=]{
                downloadDocument(str("storage")!="site"?origin+"/api/native/document/bill/"+token:origin+"/api/public/bill/"+token+"/pdf",text(bill,"reference"));
            });
        }
        for(QString channel:{"Email","WhatsApp"}){
            if(!data.value("integrations")[channel].toBool())continue;
            auto *to=field(box,channel=="Email"?"Email address":"WhatsApp number with country code");
            button(box,"Send by "+channel,[=]{
                api("/studio/deliver",{{"id",bill["id"]},{"version",bill["version"]},
                    {"kind",channel},{"to",to->text().trimmed()}},[this](QJsonValue){notice("Invoice PDF queued.");});
            });
        }
        finishForm(box);
    }
    void viewBooking(const Obj booking){
        auto *box=reset(true);
        label(box,text(booking,"name"),"brand");
        label(box,text(booking,"buyer")+" · "+text(booking,"company"));
        label(box,text(booking,"tier")+" × "+number(booking["quantity"].toDouble()));
        label(box,money(booking["total"].toDouble())+" · "+text(booking,"provider")+" · "+text(booking,"state"));
        label(box,date(text(booking,"created_at")),"muted");
        if(!text(booking,"review_note").isEmpty())label(box,text(booking,"review_note"));
        auto reference=text(booking,"upi_ref");
        if(!reference.isEmpty())label(box,"UPI · "+text(booking,"upi_payee")+" · "+reference);
        if(str("storage")=="local"&&booking["number"].isString())showCode(box,text(booking,"number"),"pass");
        if(owner() && booking["state"]=="reserved"){
            auto review=[=](Obj payload){
                payload["id"]=booking["id"];
                api("/studio/review",payload,[this](QJsonValue){
                    feedback="Payment review updated.";showPage("bookings");
                });
            };
            if(booking["provider"]=="stripe")
                button(box,"Check checkout status",[=]{review({{"decision","check"}});});
            if(booking["provider"]=="upi"&&!reference.isEmpty()){
                label(box,"Check the credited amount and reference in the receiving bank account before issuing passes.","muted");
                auto *amount=field(box,"Credited amount (₹)");
                auto *verified=new QCheckBox("I verified the bank credit");box->addWidget(verified);
                button(box,"Approve and issue passes",[=]{
                    if(!verified->isChecked()||paiseValue(amount)!=booking["total"].toDouble()){
                        notice("Verify the credited amount first.");return;
                    }
                    review({{"decision","approve"},{"amount",paiseValue(amount)},{"reference",reference}});
                },"primary");
                auto *note=field(box,"Rejection reason for buyer");note->setMaxLength(200);
                button(box,"Reject payment",[=]{
                    if(note->text().trimmed().isEmpty()){notice("Give a reason for rejection.");return;}
                    review({{"decision","reject"},{"note",note->text()},{"reference",reference}});
                });
            }
        }
        finishForm(box);
    }
