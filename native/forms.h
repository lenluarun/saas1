#include "fields.h"
    // Forms are delivered only with their authorized module. Adapters provide
    // native input controls for the same payloads used by /api/action.
    void packageForm(Obj form,Obj original={}){
        QString kind=text(form,"action");
        if(!QStringList{"product","newOrder","customer","event"}.contains(kind))return;
        auto *box=reset(true);
        if(!original.isEmpty()){
            form["title"]="Save product";
            Obj defaults{{"id",original["id"]},{"previous_stock",original["stock"]},
                         {"promo",original["promo"]},{"expiry",original["expiry"]}};
            form["defaults"]=defaults;
        }
        label(box,text(form,"title"),"brand");
        using Read=std::function<QJsonValue()>;
        QMap<QString,Read> inputs;
        QCheckBox *publish=nullptr;
        for(QJsonValue def:form["fields"].toArray()){
            Arr spec=def.toArray();
            auto name=spec.at(0).toString(),caption=spec.at(1).toString(),type=spec.at(2).toString();
            if(type=="line"){
                inputs[name]=orderLines(box);
            }else if(type=="date"){
                label(box,caption);
                auto *time=new QDateTimeEdit(QDateTime::currentDateTime().addDays(1).addSecs(name=="starts_at"?0:3600));
                time->setDisplayFormat("dd MMM yyyy HH:mm");box->addWidget(time);
                inputs[name]=[=]{return time->dateTime().toUTC().toString(Qt::ISODate);};
            }else if(type=="tier"){
                inputs[name]=eventTiers(box);
                inputs["questions"]=eventQuestions(box);
                if(str("storage")=="local"){label(box,"Private event on this device","muted");continue;}
                publish=new QCheckBox("Publish and open bookings");box->addWidget(publish);
                inputs["publish"]=[=]{return publish->isChecked();};
            }else if(type=="unit"){
                label(box,caption);auto *unit=new QComboBox;unit->addItems({"ea","kg"});unit->setCurrentText(text(original,"unit"));box->addWidget(unit);
                inputs[name]=[=]{return unit->currentText();};
            }else{
                auto start=spec.at(3).toString();
                if(original.contains(name))start=type=="paise"?rupees(original[name].toDouble()):original[name].toVariant().toString();
                if(name=="stock"&&!original.isEmpty())caption="Stock on hand";
                auto *input=field(box,caption,start);
                if(name=="barcode")cameraButton(box,input);
                inputs[name]=[=]()->QJsonValue{
                    if(type!="number"&&type!="paise")return input->text().trimmed();
                    bool ok=false;double num=input->text().toDouble(&ok);
                    if(!ok||!std::isfinite(num)||num<0)return {};
                    return type=="paise"?std::round(num*100):num;
                };
            }
        }
        if(kind=="product"){
            auto *format=new QComboBox;
            label(box,"Barcode type");box->addWidget(format);
            format->addItems({"code128","ean13","upca"});format->setCurrentText(text(original,"symbology"));
            inputs["symbology"]=[=]{return format->currentText();};
            auto *mrp=field(box,"Regular price (₹)",original["regular"].isDouble()?rupees(original["regular"].toDouble()):"");
            inputs["regular"]=[=]()->QJsonValue{
                if(mrp->text().trimmed().isEmpty())return QJsonValue(QJsonValue::Undefined);
                double n=paiseValue(mrp);return n>=0?QJsonValue(n):QJsonValue();
            };
            auto *expiry=field(box,"Expiry date",text(original,"expiry").left(10),"YYYY-MM-DD");
            inputs["expiry"]=[=]()->QJsonValue{
                auto raw=expiry->text().trimmed();
                if(raw.isEmpty())return "";
                return QDate::fromString(raw,Qt::ISODate).isValid()?QJsonValue(raw):QJsonValue();
            };
        }
        if(kind=="product"){
            auto *preview=sidePaper("productDraft","Product preview");
            auto refresh=[=]{
                auto current=original;
                for(auto i=inputs.cbegin();i!=inputs.cend();++i)current[i.key()]=i.value()();
                preview->setHtml(productPaper(current));
            };
            for(auto *edit:box->parentWidget()->findChildren<QLineEdit*>())
                connect(edit,&QLineEdit::textChanged,preview,refresh);
            for(auto *option:box->parentWidget()->findChildren<QComboBox*>())
                connect(option,&QComboBox::currentIndexChanged,preview,refresh);
            refresh();
        }
        auto id=uuid();
        auto *save=button(box,text(form,"title"),[=]{
            Obj payload=form["defaults"].toObject();
            for(auto it=inputs.begin();it!=inputs.end();++it){
                auto value=it.value()();
                if(value.isNull()){notice("Check "+it.key());return;}
                payload[it.key()]=value;
            }
            action(kind,payload,id,payload.value("publish").toBool()?"Event published.":text(form,"success"));
        },"primary");
        if(publish)connect(publish,&QCheckBox::toggled,save,[=](bool on){
            save->setText(on?"Publish event":text(form,"title"));
        });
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
            if(screens().contains("sale"))shelfScanner(box);
            if(screens().contains("sale"))button(box,"Scan barcode or search products",[this]{showPage("sale");});
            if(screens().contains("checkin"))button(box,"Event entry",[this]{showPage("checkin");});
            if(screens().contains("pack"))button(box,"Pack an order",[this]{showPage("pack");});
            return;
        }
        if(page=="bookings"||page=="bills"){
            auto *box=card(body,page=="bills"?"Saved bills":"Bookings");
            if(page=="bills"){
                button(actions,"New bill",[this]{billForm();},"primary");
                auto *view=sidePaper("billListPaper","Invoice preview");
                view->setPlainText("Create a bill to see its preview here.");
                if(disconnected&&!cachedBills.isEmpty())
                    view->setHtml(paperHtml(savedInvoice(cachedBills.first().toObject()),"Offline copy"));
            }
            if(page=="bills"){
                for(auto file:pendingEdits()){
                    auto queued=readRequest(file);
                    if(queued["path"]=="/studio/bills"){
                        auto doc=queued.value("input")["document"].toObject();
                        auto ref=text(queued,"id").left(8);
                        button(box,text(doc,"customer").left(18)+" · "+ref+" · Pending sync",[=]{
                            auto quote=invoiceQuote(doc,doc["coupon"].toString().trimmed().isEmpty()?0:
                                data.value("tenant")["brand"]["couponPercent"].toDouble());
                            previewDocument(quote,"Pending sync · estimate","A4");
                        });
                    }
                }
                if(disconnected&&str("storage")!="local"){
                    label(box,billsSynced.isEmpty()?"Offline · Open bills online once to cache them.":
                        "Offline · Saved on this device "+date(billsSynced),"muted");
                    for(QJsonValue saved:cachedBills){
                        auto doc=saved["document"].toObject();
                        button(box,saved["reference"].toString()+" · "+money(saved["total"].toDouble()),[=]{
                            auto quote=invoiceQuote(doc,doc["couponPercent"].toDouble());
                            quote["total"]=saved["total"];quote["reference"]=saved["reference"];
                            previewDocument(quote,"Offline copy","A4");
                        });
                    }
                    return;
                }
            }
            api("/studio/"+page,{},[=](QJsonValue rows){
                if(page=="bills"){
                    forgetBills();
                    if(paperPane&&!rows.toArray().isEmpty()){
                        auto first=rows.toArray().first().toObject();
                        if(auto *view=paperPane->findChild<QTextBrowser*>("billListPaper"))
                            view->setHtml(paperHtml(savedInvoice(first),first["paid_at"].isString()?"Paid":"Payment due"));
                    }
                    int bytes=0;
                    for(QJsonValue row:rows.toArray()){
                        auto clean=row.toObject();clean.remove("token");
                        auto doc=clean["document"].toObject();doc.remove("payment");clean["document"]=doc;
                        bytes+=QJsonDocument(clean).toJson(QJsonDocument::Compact).size();
                        if(bytes>512*1024 || cachedBills.size()>=50)break;
                        cachedBills.append(clean);
                    }
                    billsSynced=QDateTime::currentDateTimeUtc().toString(Qt::ISODate);rememberWorkspace();
                    label(box,str("storage")=="local"?"Saved on this device. Select a bill to preview or export it.":"Open a bill to preview or save a copy. Up to 50 recent bills are available offline with remembered sign-in.","muted");
                }
                if(rows.toArray().isEmpty())label(box,page=="bills"?"Create your first bill.":"No records yet.","muted");
                for(QJsonValue v:rows.toArray()){
                    auto *panel=new WorkspaceRow;box->addWidget(panel);
                    panel->setAccessibleName(v["reference"].toString());
                    if(page=="bills")panel->preview=[=]{
                        if(!panel->isVisible()||!paperPane)return;
                        if(auto *view=paperPane->findChild<QTextBrowser*>("billListPaper"))
                            view->setHtml(paperHtml(savedInvoice(v.toObject()),v["paid_at"].isString()?"Paid":"Payment due"));
                    };
                    auto *r=new QBoxLayout(width()<670||(page=="bills"&&width()<1350)?QBoxLayout::TopToBottom:QBoxLayout::LeftToRight,panel);
                    r->setContentsMargins(0,0,0,0);
                    label(r,page=="bills"?v["reference"].toString()+" · "+v["document"]["customer"].toString():
                        v["name"].toString()+" · "+v["buyer"].toString()+" · "+v["state"].toString());
                    if(width()>=670)r->addStretch();
                    label(r,money(v["total"].toDouble()));
                    if(page=="bills" && !v["paid_at"].isString())
                        button(r,"Edit bill",[=]{billForm(v.toObject());});
                    if(page=="bills"){
                        auto bill=v.toObject();
                        auto *open=button(r,"View bill",[=]{viewBill(bill);});
                        auto live=[=]{return !waiting&&page=="bills"&&panel->isVisible()&&screens().contains("bills");};
                        open->setContextMenuPolicy(Qt::ActionsContextMenu);
                        open->addAction("Preview invoice",[=]{
                            if(!live())return;
                            auto doc=bill["document"].toObject();
                            auto summary=invoiceQuote(doc,doc["couponPercent"].toDouble());
                            summary["reference"]=bill["reference"];summary["total"]=bill["total"];
                            previewDocument(summary,bill["paid_at"].isString()?"Paid":"Payment due","A4");
                        });
                        open->addAction("Copy invoice number",[=]{if(live())QApplication::clipboard()->setText(text(bill,"reference"));});
                        if(!bill["paid_at"].isString())open->addAction("Edit bill",[=]{if(live())billForm(bill);});
                        panel->addActions(open->actions());
                        auto *more=button(r,"…",[=]{panel->options();},"flat");more->setAccessibleName("Invoice options");
                    }
                    else button(r,"View booking",[=]{viewBooking(v.toObject());});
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
            label(box,"Invoice fields","brand");
            label(box,"Check to show a field. Select a field to change its label or position.","muted");
            auto *fields=new QListWidget;fields->setMinimumHeight(220);box->addWidget(fields);
            fields->setWordWrap(true);
            auto addField=[=](Obj data){
                auto *item=new QListWidgetItem(text(data,"label"),fields);
                item->setCheckState(data["hidden"].toBool()?Qt::Unchecked:Qt::Checked);
                item->setData(Qt::UserRole,data["key"].toString());
            };
            for(QJsonValue item:invoice["fields"].toArray())addField(item.toObject());
            auto *caption=field(box,"Field label");caption->setMaxLength(120);
            connect(fields,&QListWidget::currentItemChanged,caption,[=](QListWidgetItem *item){
                caption->setText(item?item->text():QString());
            });
            connect(caption,&QLineEdit::textEdited,fields,[=](QString value){
                if(fields->currentItem())fields->currentItem()->setText(value);
            });
            fields->setCurrentRow(0);
            auto *moves=row(box);
            for(int delta:{-1,1})button(moves,delta<0?"Move up":"Move down",[=]{
                int i=fields->currentRow(),to=i+delta;
                if(i<0||to<0||to>=fields->count())return;
                auto *item=fields->takeItem(i);fields->insertItem(to,item);fields->setCurrentItem(item);
            });
            button(box,"Add custom text",[=]{
                if(fields->count()>=60){notice("Maximum 60 invoice fields.");return;}
                addField({{"label","Custom text"},{"key","custom"}});
                fields->setCurrentRow(fields->count()-1);caption->setFocus();caption->selectAll();
            });
            button(box,"Remove custom text",[=]{
                if(fields->currentItem()&&fields->currentItem()->data(Qt::UserRole).toString()=="custom")
                    delete fields->takeItem(fields->currentRow());
            });
            auto studioSample=[=]()->Obj{
                const QMap<QString,QString> sample{
                    {"legal",legal->text()},{"store",str("name")},{"address",text(t,"address")},
                    {"registration",cin->text()},{"food",fssai->text()},{"supply",place->text()},
                    {"reference","SAMPLE-01"},{"order","SAMPLE"},{"counter",store->text()+" / "+pos->text()},
                    {"customer","Sample customer"},{"items","Sample item\n2 × "+money(5000)},
                    {"quantity","2"},{"gross",money(10000)},{"before",money(10000)},
                    {"tax",money(500)},{"net",money(10500)},{"payment","Cash"},
                    {"paid",money(10500)},{"due",money(0)},{"breakdown","5% · "+money(500)},
                    {"terms",terms->text()},{"support",support->text()},{"footer",text(brand,"footer")}
                };
                Arr rows;
                for(int i=0;i<fields->count();i++){
                    auto *item=fields->item(i);
                    if(item->checkState()!=Qt::Checked)continue;
                    auto key=item->data(Qt::UserRole).toString(),value=sample.value(key);
                    if(!value.isEmpty()||key=="custom"||key=="title")
                        rows.append(Obj{{"key",key},{"label",item->text()},{"value",value}});
                }
                return {{"merchant",""},{"studioRows",rows}};
            };
            auto *live=sidePaper("studioPaper","Receipt preview");
            auto render=[=]{live->setHtml(paperHtml(studioSample(),"Sample receipt"));};
            for(auto *field:{legal,cin,fssai,place,store,pos,support,terms})
                connect(field,&QLineEdit::textChanged,live,render);
            connect(fields,&QListWidget::itemChanged,live,render);
            connect(fields->model(),&QAbstractItemModel::rowsInserted,live,render);
            connect(fields->model(),&QAbstractItemModel::rowsRemoved,live,render);
            render();
            button(box,"Preview receipt",[=]{previewDocument(studioSample(),"Sample receipt");});
            button(box,"Save receipt",[=]()mutable{
                Arr order;
                for(int i=0;i<fields->count();i++){
                    auto *item=fields->item(i);
                    order.append(Obj{{"key",item->data(Qt::UserRole).toString()},{"label",item->text()},
                                     {"hidden",item->checkState()!=Qt::Checked}});
                }
                invoice["fields"]=order;
                invoice["cin"]=cin->text();invoice["fssai"]=fssai->text();
                invoice["store"]=store->text();invoice["pos"]=pos->text();
                invoice["legal"]=legal->text();invoice["place"]=place->text();
                invoice["support"]=support->text();invoice["terms"]=terms->text();brand["invoice"]=invoice;
                saveBrand(str("name"),brand);
            },"primary");
            return;
        }
        storageOptions(body);
        if(str("role")=="owner")branding(brand);
        auto *team=card(body,"Team");
        if(owner()&&str("storage")=="cloud")
            button(team,"Invite by link or QR",[this]{staffInvitation();},"primary");
        if(owner()&&str("storage")=="local")
            label(team,"Manage sign-in invitations in OGD under Owner tools → Desktop licenses → Lenlu BM. Local business records stay on this device.","muted");
        for(QJsonValue member:data["staff"].toArray()){
            label(team,member["name"].toString()+" · "+member["role"].toString()+" · "+member["department"].toString("all"));
            if(owner()){
                auto activity=[=](QString key){
                    auto value=member[key].toString();return value.isEmpty()?QString("No record"):date(value);
                };
                label(team,"Last login · "+activity("last_login")+"\nLast active · "+activity("last_seen"),"muted");
                if(screens().contains("receipts"))button(team,"View sales",[=]{
                    reportStaff=member["id"].toString();reportChannel.clear();reportMethod.clear();
                    reportDept.clear();reportTab=1;showPage("receipts");
                });
            }
            if(owner()&&member["role"]!="owner"&&!member["agency"].toBool()&&
               member["id"]!=account["actor"]&&!member["event_id"].isString())
                button(team,"Edit staff",[=]{editStaff(member.toObject());});
        }
        if(str("storage")!="local")button(team,"Add staff",[this]{staffForm();});
        auto *options=card(body,"Workspace settings");
        button(options,"Account security",[this]{accountSecurity();});
        if(screens().contains("google"))button(options,"Google Workspace",[this]{showPage("google");});
        if(owner())setupLink(options);
        button(options,"My subscription",[this]{showPage("plan");});
    }
    void branding(Obj brand){
        auto *box=card(body,"Workspace branding");
        auto *name=field(box,"Business name",str("name"));
        QMap<QString,QLineEdit*> edits;
        for(auto spec:QStringList{"couponCode|Register coupon code","couponPercent|Coupon discount (%)","logo|Logo URL","primary|Primary color","secondary|Secondary color","address|Business address","taxId|Tax registration number","upi|Merchant UPI ID","footer|Receipt footer"}){
            auto bits=spec.split("|");auto k=bits.first();
            edits[k]=field(box,bits.last(),brand[k].toVariant().toString());
        }
        label(box,"Currency · INR");
        label(box,"Invoice tax system");
        auto *tax=new QComboBox;box->addWidget(tax);
        tax->addItems({"Sales tax","VAT","GST","GST (intra-state)","GST (inter-state)"});
        tax->setCurrentText(brand.value("taxSystem").toString("Sales tax"));
        button(box,"Save changes",[=]()mutable{
            brand["taxSystem"]=tax->currentText();brand["currency"]="INR";
            for(auto it=edits.begin();it!=edits.end();++it)brand[it.key()]=it.value()->text().trimmed();
            saveBrand(name->text(),brand);
        },"primary");
    }
    void saveBrand(QString name,Obj brand){
        if(!brand.contains("template"))brand["template"]=data["template"];
        api("/settings",{{"name",name},{"brand",brand}},[this](QJsonValue){feedback="Settings saved.";if(str("storage")=="local")showPage(page);else sync();});
    }
