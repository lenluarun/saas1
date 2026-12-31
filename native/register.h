    void photo(QLabel* image, QString path, QSize size){
        image->setFixedHeight(size.height());
        image->setAlignment(Qt::AlignCenter);
        if(!QRegularExpression("^/products/[0-9]+[.]jpg$").match(path).hasMatch())return;
        auto set=[=](const QPixmap& pix){image->setPixmap(pix.scaled(size,Qt::KeepAspectRatio,Qt::SmoothTransformation));};
        if(thumbnails.contains(path)){set(thumbnails[path]);return;}
        QNetworkRequest req{QUrl(origin+path)};req.setTransferTimeout(10000);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
        auto *reply=net.get(req);
        connect(reply,&QNetworkReply::finished,image,[=]{
            QPixmap pix;
            if(!reply->error() && pix.loadFromData(reply->readAll(),"JPG")){
                if(thumbnails.size()<100)thumbnails.insert(path,pix);
                set(pix);
            }
        });
        connect(reply,&QNetworkReply::finished,reply,&QObject::deleteLater);
    }
    void quoteCart(Arr next,QString code){
        auto cached=[=]{
            auto quote=localQuote(next,code);
            if(quote.isEmpty())return;
            disconnected=true;cart=next;coupon=code;
            checkout(quote);notice("Offline · Cash only. Final totals will be verified on sync.");
        };
        if(disconnected&&str("storage")!="local"){cached();return;}
        api("/native/quote",{{"items",next},{"coupon",code}},[=](QJsonValue result){
            cart=next;coupon=code;
            checkout(result.toObject());
        },false,[=](int status,QString error){
            if(!status||status==503)cached();else notice(error);
        });
    }
    void appendLine(Obj p,double amount,bool cameraScan=false){
        if(p.isEmpty()||!(amount>0)){notice("Choose a product and quantity.");return;}
        Arr next=cart;bool found=false;
        for(int i=0;i<next.size();i++){
            auto item=next.at(i).toObject();
            if(item["product_id"]==p["id"]){item["qty"]=item["qty"].toDouble()+amount;next[i]=item;found=true;break;}
        }
        if(!found)next.append(Obj{{"product_id",p["id"]},{"qty",amount}});
        if(cameraScan){
            auto quote=localQuote(next,coupon);
            if(!quote.isEmpty()){cart=next;checkout(quote);notice(text(p,"name")+" · Added to cart");}
        }else quoteCart(next,coupon);
    }
    QPointer<QComboBox> registerCustomer;
    static QString itemCode(QString term){
        term=term.trimmed();return term.startsWith("item:")?term.mid(5).trimmed():term;
    }
    void sale(){
        auto countPending=pendingSales().size();
        if(countPending){
            label(body,number(countPending)+" pending sale(s) · Refresh to synchronize.","muted");
            button(body,"Pending receipts",[this]{
                auto *box=reset(true);label(box,"Pending receipts","brand");
                label(box,"Wait for synchronization before treating a local receipt as confirmed.","muted");
                for(const auto &file:pendingSales()){
                    auto request=readRequest(file);
                    auto saved=request["localReceipt"].toObject();
                    if(saved.isEmpty()){
                        label(box,"Preview unavailable · "+text(request,"id").left(8),"muted");
                        continue;
                    }
                    auto *show=button(box,text(saved,"reference")+" · "+money(saved["total"].toDouble()),
                        [=]{previewDocument(saved,"Pending confirmation");});
                    show->setAccessibleName("Preview pending receipt");
                }
                finishForm(box);
            });
        }
        const auto holds=data["holds"].toArray();
        if(screens().contains("inventory"))button(actions,"Edit inventory",[this]{showPage("inventory");});
        button(actions,"Held carts ("+number(holds.size())+")",[=]{
            if(!cart.isEmpty()){notice("Hold or finish the current sale before resuming a cart.");return;}
            auto *box=reset(true);label(box,"Held carts","brand");
            for(QJsonValue h:holds){
                QString id=uuid();
                button(box,h["name"].toString().left(30),[=]{action("resume",{{"id",h["id"]}},id,"Cart resumed.");});
            }
            if(!holds.size())label(box,"No held carts.");
            button(box,"Close",[this]{showPage("sale");});scroll->setWidget(shell->parentWidget());
        });
        auto *sides=new QBoxLayout(width()>=1120?QBoxLayout::LeftToRight:QBoxLayout::TopToBottom);
        sides->setSpacing(17);body->addLayout(sides);
        auto *left=new QVBoxLayout;cartArea=new QVBoxLayout;
        sides->addLayout(left,3);sides->addLayout(cartArea,2);
        auto *query=new QLineEdit;query->setPlaceholderText("Scan barcode or search products");query->setAccessibleName("Find product");
        query->addAction(glyph("scanner"),QLineEdit::LeadingPosition);left->addWidget(query);
        auto *focus=new QShortcut(QKeySequence("F2"),query);connect(focus,&QShortcut::activated,query,[=]{query->setFocus();query->selectAll();});
        auto *count=new QLineEdit("1");count->setAccessibleName("Quantity");count->setMaximumWidth(65);
        query->setMaxLength(3000);
        cameraButton(left,query,[=](QString raw){
            if(raw.startsWith("tm1.")){emit query->returnPressed();return;}
            auto p=exactProduct(raw);
            if(p.isEmpty()){notice("No exact product match. Review the code.");return;}
            appendLine(p,count->text().toDouble(),true);
        });
        if(str("role")!="floor")button(width()>=1180?actions:left,"Find receipt",[this]{findReceipt();})->setIcon(glyph("bills"));
        auto *filters=row(left);auto *category=new QComboBox;category->addItem("All items");
        category->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);category->setMinimumContentsLength(6);
        filters->addWidget(category,1);
        for(QJsonValue p:data["products"].toArray()){
            auto c=p["category"].toString();
            if(!c.isEmpty()&&category->findText(c)<0)category->addItem(c);
        }
        filters->addWidget(count);
        auto *list=new QListWidget;list->setViewMode(QListView::IconMode);list->setMovement(QListView::Static);
        list->setResizeMode(QListView::Adjust);list->setWrapping(true);list->setWordWrap(true);
        list->setSpacing(5);
        const int listSpace=width()>=1120?int((width()-railWidth()-108)*0.6):width()-(width()>760?railWidth()+65:49);
        const int tile=qBound(108,listSpace/qMax(2,listSpace/164)-13,204);
        list->setIconSize(QSize(tile-18,width()<420?69:98));
        list->setStyleSheet(QString("QListWidget{padding:0;background:transparent;border:none;min-height:%1px} QListWidget::item{padding:6px;background:").arg(width()<800?200:480)+
            QString(dark()?"#282a24":"#fffefa")+";border:1px solid "+(dark()?"#babfb2":"#262823")+"} QListWidget::item:selected{background:#ffe137;color:#151613}");
        left->addWidget(list);
        auto *add=button(filters,"Add to cart",[=]{
            auto raw=query->text().trimmed();
            if(!list->currentItem()&&(raw.startsWith("tm1.")||(str("storage")=="local"&&raw.startsWith("bm-member:")))){
                api("/loyalty",{{"token",raw}},[=](QJsonValue reply){
                    auto id=reply["id"].toString();
                    int i=registerCustomer?registerCustomer->findData(id):-1;
                    if(i<1){notice("Customer unavailable. Refresh the register.");return;}
                    registerCustomer->setCurrentIndex(i);customerId=id;mobile.clear();query->clear();
                    for(auto *e:section->findChildren<QLineEdit*>())if(e->accessibleName()=="Customer mobile")e->clear();
                    notice("Loyalty account selected.");
                });return;
            }
            if(list->currentItem())appendLine(list->currentItem()->data(Qt::UserRole).value<Obj>(),count->text().toDouble());
            else notice("Select a product first.");
        });
        auto fill=[=]{
            list->clear();
            auto term=itemCode(query->text());
            int rank=0,best=-1;
            for(QJsonValue v:data["products"].toArray()){
                Obj p=v.toObject();
                if(category->currentIndex()&&text(p,"category")!=category->currentText())continue;
                if(!(text(p,"name")+" "+text(p,"sku")+" "+text(p,"barcode")).contains(term,Qt::CaseInsensitive))continue;
                int match=text(p,"barcode")==term?3:text(p,"sku")==term?2:text(p,"barcode")==query->text().trimmed()?1:0;
                if(match>rank){best=list->count();rank=match;}
                auto *item=new QListWidgetItem(text(p,"name")+"\n"+money(p["price"].toDouble())+"  ·  "+qty(p),list);
                item->setSizeHint(QSize(tile,width()<420?172:194));item->setData(Qt::UserRole,p);item->setToolTip(text(p,"name"));
                auto path=text(p,"image");
                if(!QRegularExpression("^/products/[0-9]+[.]jpg$").match(path).hasMatch())continue;
                if(thumbnails.contains(path)){item->setIcon(thumbnails[path]);continue;}
                QPersistentModelIndex pos(list->indexFromItem(item));
                auto *holder=new QLabel(list);holder->hide();
                QNetworkRequest req{QUrl(origin+path)};req.setTransferTimeout(8000);
                req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
                auto *reply=net.get(req);
                connect(reply,&QNetworkReply::finished,holder,[=]{
                    QPixmap pix;
                    if(pos.isValid() && !reply->error() && pix.loadFromData(reply->readAll(),"JPG")){
                        if(thumbnails.size()<100)thumbnails.insert(path,pix);
                        list->item(pos.row())->setIcon(pix);
                    }
                    holder->deleteLater();
                });
                connect(reply,&QNetworkReply::finished,reply,&QObject::deleteLater);
            }
            if(list->count()&&(best>=0||term.isEmpty()||list->count()==1))
                list->setCurrentRow(qMax(0,best),QItemSelectionModel::NoUpdate);
        };
        fill();
        connect(query,&QLineEdit::textChanged,list,fill);
        connect(category,&QComboBox::currentIndexChanged,list,fill);
        connect(query,&QLineEdit::returnPressed,add,&QPushButton::click);
        connect(list,&QListWidget::itemClicked,add,[=]{add->click();});
        if(cart.isEmpty())checkout({});else quoteCart(cart,coupon);
    }
    void checkout(Obj quote){
        if(!cartArea)return;
        if(auto *previous=cartArea->takeAt(0)){
            if(auto *w=previous->widget()){w->hide();w->deleteLater();}
            delete previous;
        }
        auto *panel=new QWidget;auto *layout=new QVBoxLayout(panel);layout->setContentsMargins(0,0,0,0);
        cartArea->addWidget(panel);
        auto *box=card(layout,"Current sale");
        auto *phone=field(box,"Customer mobile",mobile,"Enter number for loyalty & receipt");
        connect(phone,&QLineEdit::textChanged,this,[this](QString v){mobile=v;});
        auto *customer=new QComboBox;registerCustomer=customer;customer->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        customer->addItem("Walk-in customer","");
        for(QJsonValue c:data["customers"].toArray())customer->addItem(c["name"].toString()+" · "+c["phone"].toString(),c["id"].toString());
        customer->setCurrentIndex(qMax(0,customer->findData(customerId)));box->addWidget(customer);
        connect(customer,&QComboBox::activated,this,[=]{customerId=customer->currentData().toString();phone->clear();});
        if(cart.isEmpty()){
            auto *emptyPaper=paperBrowser();
            emptyPaper->setObjectName("salePaper");emptyPaper->setAccessibleName("Bill preview");
            emptyPaper->setFixedHeight(145);
            emptyPaper->setHtml(paperHtml({{"total",0},{"title","Bill"}},"Unpaid preview"));
            box->addWidget(emptyPaper);
            box->addSpacing(24);
            auto *bag=label(box,"");bag->setPixmap(glyph("orders").pixmap(28,28));bag->setAlignment(Qt::AlignCenter);
            auto *empty=label(box,"Your cart is empty");empty->setAlignment(Qt::AlignCenter);empty->setStyleSheet("font-weight:700");
            label(box,"Scan or select a product.","muted")->setAlignment(Qt::AlignCenter);
            box->addSpacing(22);
            auto *total=row(box);label(total,"Total")->setStyleSheet("font-weight:700;font-size:16px");total->addStretch();
            label(total,money(0))->setStyleSheet("font-weight:700;font-size:16px");
            button(box,"Checkout",[]{},"primary")->setEnabled(false);
            button(box,"Hold cart",[]{})->setEnabled(false);
            layout->addStretch();return;
        }
        int i=0;
        for(QJsonValue line:quote["items"].toArray()){
            int index=i++;
            auto *r=row(box);
            label(r,line["name"].toString()+" × "+number(line["qty"].toDouble())+" · "+money(line["total"].toDouble()));
            button(r,"Remove",[=]{
                Arr next=cart;next.removeAt(index);
                if(next.isEmpty()){cart={};coupon.clear();checkout({});}else quoteCart(next,coupon);
            });
        }
        auto *code=field(box,"Coupon",coupon);
        button(box,"Apply coupon",[=]{quoteCart(cart,code->text().trimmed());});
        label(box,"Tax   "+money(quote["tax"].toDouble()),"muted");
        label(box,"Total   "+money(quote["total"].toDouble()),"amount");
        auto *payment=new QComboBox;payment->addItems({"Cash","Card","UPI","Wallet","Store credit"});box->addWidget(payment);
        auto *split=new QComboBox;split->addItems({"No split","Cash","Card","UPI","Wallet","Store credit"});box->addWidget(split);
        auto *part=field(box,"Second payment (₹)","0");part->setEnabled(false);
        connect(split,&QComboBox::currentIndexChanged,part,[=](int n){part->setEnabled(n>0);});
        auto *exchange=new QComboBox;
        exchange->setAccessibleName("Exchange credit note");
        exchange->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        exchange->addItem("New sale without exchange");
        if((!disconnected||str("storage")=="local") && (str("role")=="owner" || str("role")=="cashier")){
            for(QJsonValue sale:data["sales"].toArray()){
                if(sale["channel"]!="Retail POS")continue;
                for(QJsonValue note:sale["credits"].toArray()){
                    if(note["replacement"].isString())continue;
                    Obj link{{"id",sale["id"]},{"reference",note["reference"]}};
                    exchange->addItem(note["reference"].toString()+" · "+sale["customer"].toString(),link);
                }
            }
        }
        box->addWidget(exchange);exchange->setVisible(exchange->count()>1);
        auto proposedBill=[=]{
            Obj draft=quote;
            draft["customer"]=customer->currentIndex()>0?customer->currentText():QString("Walk-in customer");
            draft["footer"]=data.value("tenant")["brand"]["footer"];
            const double amount=quote["total"].toDouble();
            double second=split->currentIndex()?paiseValue(part):0;
            if(!split->currentIndex() || (second>0 && second<amount && split->currentText()!=payment->currentText())){
                Arr tenders{Obj{{"method",payment->currentText()+" (proposed)"},{"amount",amount-second}}};
                if(second>0)tenders.append(Obj{{"method",split->currentText()+" (proposed)"},{"amount",second}});
                draft["payments"]=tenders;
            }else draft["notes"]="Complete the split to preview payment amounts.";
            return draft;
        };
        auto *paper=paperBrowser();
        paper->setObjectName("salePaper");paper->setAccessibleName("Bill preview");
        paper->setFixedHeight(qBound(195,height()/3,365));
        box->insertWidget(1,paper);
        auto redraw=[=]{
            if(code->text().trimmed()!=coupon)paper->setPlainText("Apply the coupon to update the bill preview.");
            else paper->setHtml(paperHtml(proposedBill(),"Unpaid preview"));
        };
        for(auto *combo:{payment,split,customer})connect(combo,&QComboBox::currentIndexChanged,paper,redraw);
        for(auto *input:{code,part})connect(input,&QLineEdit::textChanged,paper,redraw);
        redraw();
        button(box,"Preview bill",[=]{
            if(code->text().trimmed()!=coupon){notice("Apply the coupon before previewing the bill.");return;}
            previewDocument(proposedBill(),"Unpaid preview");
        });
        auto *confirm=new QCheckBox("I verified payment");box->addWidget(confirm);
        auto id=uuid();
        auto *complete=button(box,"Complete sale",[=]{
            if(!confirm->isChecked()){notice("Verify payment before completing this sale.");return;}
            if(code->text().trimmed()!=coupon){notice("Apply the coupon before completing this sale.");return;}
            double amount=quote["total"].toDouble(),second=0;
            if(split->currentIndex()){
                bool ok=false;double n=part->text().toDouble(&ok);
                second=std::round(n*100);
                if(!ok||!std::isfinite(n)||n!=second/100||second<=0||second>=amount||split->currentText()==payment->currentText()){
                    notice("Choose different tenders and check the second payment.");return;
                }
            }
            Arr pay{Obj{{"method",payment->currentText()},{"amount",amount-second}}};
            if(second>0)pay.append(Obj{{"method",split->currentText()},{"amount",second}});
            Obj input{{"items",cart},{"payments",pay},{"coupon",coupon}};
            if(exchange->currentIndex()>0){
                if(disconnected&&str("storage")!="local"){notice("Reconnect to verify the exchange.");return;}
                input["exchange"]=exchange->currentData().value<Obj>();
            }
            if(!customerId.isEmpty())input["customer_id"]=customerId;
            if(!mobile.trimmed().isEmpty())input["phone"]=mobile.trimmed();
            submitSale(input,id,quote);
        },"primary");
        complete->setShortcut(QKeySequence("F8"));
        auto holdId=uuid();
        button(box,"Hold cart",[=]{action("hold",{{"name","Cart "+QTime::currentTime().toString("HH:mm:ss")},{"items",cart}},holdId,"Cart held.");});
        layout->addStretch();
    }
