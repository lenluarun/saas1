    // Searching and switching views reuse in-flight thumbnails. Keep them
    // behind the cashier's requests in Qt's per-host network queue.
    void getPhoto(const QString &path,QObject *context,std::function<void(const QPixmap&)> show){
        static const QRegularExpression valid("^/products/[0-9]+[.]jpg$");
        if(str("storage")=="local"||!valid.match(path).hasMatch())return;
        if(thumbnails.contains(path)){show(thumbnails[path]);return;}
        QNetworkReply *reply=pendingPhotos.value(path);
        if(!reply){
            QNetworkRequest req{QUrl(origin+path)};req.setTransferTimeout(8000);
            req.setPriority(QNetworkRequest::LowPriority);
            req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
            reply=net.get(req);pendingPhotos.insert(path,reply);
            connect(reply,&QNetworkReply::finished,this,[=]{
                reply->deleteLater();
                if(pendingPhotos.value(path)!=reply)return;
                pendingPhotos.remove(path);
                QPixmap pix;
                if(reply->error()||!pix.loadFromData(reply->readAll(),"JPG"))return;
                if(thumbnails.size()<100)thumbnails.insert(path,pix);
                reply->setProperty("thumbnail",pix);
            });
        }
        connect(reply,&QNetworkReply::finished,context,[=]{
            auto pix=reply->property("thumbnail").value<QPixmap>();
            if(!pix.isNull())show(pix);
        });
    }
    void photo(QLabel* image, QString path, QSize size){
        image->setFixedHeight(size.height());
        image->setAlignment(Qt::AlignCenter);
        getPhoto(path,image,[=](const QPixmap& pix){image->setPixmap(pix.scaled(size,Qt::KeepAspectRatio,Qt::SmoothTransformation));});
    }
    void quoteCart(Arr next,QString code){
        if(paymentWindow)return;
        auto quote=localQuote(next,code);
        if(quote.isEmpty())return;
        cart=next;coupon=code;checkout(quote);
        notice(disconnected&&str("storage")!="local"?"Offline · Cash only. Final totals will be verified on sync.":"");
    }
    void appendLine(Obj p,double amount,bool cameraScan=false){
        if(paymentWindow)return;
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
                    registerCustomer->setCurrentIndex(i);emit registerCustomer->activated(i);query->clear();
                    notice("Loyalty account selected.");
                });return;
            }
            if(list->currentItem())appendLine(list->currentItem()->data(Qt::UserRole).value<Obj>(),count->text().toDouble());
            else notice("Select a product first.");
        });
        add->setProperty("cartEdit",true);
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
                QPersistentModelIndex pos(list->indexFromItem(item));
                getPhoto(text(p,"image"),list,[=](const QPixmap &pix){
                    if(pos.isValid())list->item(pos.row())->setIcon(pix);
                });
            }
            if(list->count()&&(best>=0||term.isEmpty()||list->count()==1))
                list->setCurrentRow(qMax(0,best),QItemSelectionModel::NoUpdate);
        };
        fill();
        connect(query,&QLineEdit::textChanged,list,fill);
        connect(category,&QComboBox::currentIndexChanged,list,fill);
        connect(query,&QLineEdit::returnPressed,add,&QPushButton::click);
        connect(list,&QListWidget::itemClicked,add,[=]{add->click();});
        checkout(cart.isEmpty()?Obj{}:localQuote(cart,coupon));
    }
    void checkout(Obj quote){
        if(!cartArea)return;
        if(auto *previous=cartArea->takeAt(0)){
            if(auto *w=previous->widget()){w->hide();w->deleteLater();}
            delete previous;
        }
        auto *panel=new QWidget;auto *layout=new QVBoxLayout(panel);layout->setContentsMargins(0,0,0,0);
        cartArea->addWidget(panel);
        auto *box=card(layout);
        auto *head=row(box);label(head,"Current sale","brand");head->addStretch();
        label(head,number(cart.size())+(cart.size()==1?" item":" items"),"muted");
        auto *phone=field(box,"Customer mobile",mobile,"Enter number for loyalty & receipt");phone->setMaxLength(22);
        auto *info=label(box,"","muted");
        auto *name=new QLineEdit(customerName);name->setPlaceholderText("Customer name (optional)");
        name->setAccessibleName("Customer name");name->setMaxLength(80);box->addWidget(name);
        auto *email=new QLineEdit(customerEmail);email->setPlaceholderText("Email (optional)");
        email->setAccessibleName("Customer email");email->setMaxLength(250);box->addWidget(email);
        connect(name,&QLineEdit::textChanged,panel,[this](QString v){customerName=v.trimmed();});
        connect(email,&QLineEdit::textChanged,panel,[this](QString v){customerEmail=v.trimmed();});
        auto *member=row(box);
        auto *points=label(member,"+"+number(quote["total"].toInteger()/100)+" points on this sale","muted");
        auto *customer=new QComboBox;registerCustomer=customer;customer->setAccessibleName("Customer");
        customer->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        customer->addItem("Walk-in customer","");
        auto customers=data["customers"].toArray();
        for(QJsonValue c:customers)customer->addItem(c["name"].toString()+" · "+c["phone"].toString(),c["id"].toString());
        customer->setCurrentIndex(qMax(0,customer->findData(customerId)));box->addWidget(customer);
        auto *clear=button(member,"Clear customer",[=]{customer->setCurrentIndex(0);emit customer->activated(0);},"flat");
        auto *exchange=new QComboBox;exchange->setAccessibleName("Exchange credit note");
        exchange->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        auto *hint=new QLabel("The return was recorded separately. Collect the full amount of this new sale.",panel);
        hint->setObjectName("muted");hint->setWordWrap(true);
        auto updateMember=[=]{
            int i=customer->currentIndex();
            customerId=customer->currentData().toString();
            const bool known=i>0,hasPhone=!mobile.trimmed().isEmpty();
            info->setVisible(known);name->setVisible(!known&&hasPhone);email->setVisible(!known&&hasPhone);
            if(known){
                auto c=customers.at(i-1);
                info->setText(c["name"].toString()+" · "+number(c["points"].toDouble())+" points · "+money(c["wallet"].toDouble())+" credit");
            }
            points->setVisible(known||hasPhone);clear->setVisible(known||hasPhone);
            customer->setItemText(0,hasPhone?"New loyalty customer":"Walk-in customer");
            exchange->clear();exchange->addItem("New sale without exchange");
            if((!disconnected||str("storage")=="local")&&(owner()||str("role")=="cashier")){
                for(QJsonValue sale:data["sales"].toArray()){
                    if(sale["channel"]!="Retail POS"||sale["customer_id"].toString()!=customerId)continue;
                    for(QJsonValue note:sale["credits"].toArray()){
                        if(note["replacement"].isString())continue;
                        Obj link{{"id",sale["id"]},{"reference",note["reference"]}};
                        exchange->addItem(note["reference"].toString()+" · "+money(note["total"].toDouble()),link);
                        if(link==exchangeNote)exchange->setCurrentIndex(exchange->count()-1);
                    }
                }
            }
            exchangeNote=exchange->currentData().value<Obj>();
            exchange->setVisible(exchange->count()>1);hint->setVisible(!exchangeNote.isEmpty());
        };
        connect(phone,&QLineEdit::textChanged,panel,[=](QString v){
            mobile=v;exchangeNote={};name->clear();email->clear();
            auto n=normalPhone(v.trimmed());int match=0;
            if(!n.isEmpty())for(int i=0;i<customers.size();++i)
                if(normalPhone(customers.at(i)["phone"].toString())==n){match=i+1;break;}
            customer->setCurrentIndex(match);updateMember();
        });
        connect(customer,&QComboBox::activated,panel,[=](int i){
            QSignalBlocker block(phone);mobile=i>0?customers.at(i-1)["phone"].toString():QString();
            phone->setText(mobile);name->clear();email->clear();exchangeNote={};updateMember();
        });
        connect(exchange,&QComboBox::activated,panel,[=]{
            exchangeNote=exchange->currentData().value<Obj>();hint->setVisible(!exchangeNote.isEmpty());
        });
        if(cart.isEmpty()){
            box->addSpacing(14);
            auto *bag=label(box,"");bag->setPixmap(glyph("orders").pixmap(28,28));bag->setAlignment(Qt::AlignCenter);
            auto *empty=label(box,"Your cart is empty");empty->setAlignment(Qt::AlignCenter);empty->setStyleSheet("font-weight:700");
            label(box,"Scan or select a product.","muted")->setAlignment(Qt::AlignCenter);
            box->addSpacing(12);
        }
        int i=0;
        for(QJsonValue line:quote["items"].toArray()){
            int index=i++;
            auto title=line["name"].toString();
            Obj p;
            for(QJsonValue product:data["products"].toArray())if(product["id"]==cart.at(index)["product_id"]){p=product.toObject();break;}
            auto *desc=row(box);
            auto *productName=label(desc,title);productName->setStyleSheet("font-weight:700");
            desc->setStretch(0,1);
            if((owner()||str("role")=="manager")&&screens().contains("inventory"))
                button(desc,"Edit item",[=]{editProduct(p);},"flat");
            auto *price=label(desc,money(line["total"].toDouble()));price->setWordWrap(false);price->setStyleSheet("font-weight:700");
            auto *controls=row(box);
            QString detail=money(p["price"].toDouble())+" / "+text(p,"unit")+" · "+number(availableStock(p))+" available";
            if(line["discount"].toDouble()>0)detail+="\nDiscount "+money(line["discount"].toDouble());
            label(controls,detail,"muted");controls->setStretch(0,1);
            auto change=[=](double n){
                if(paymentWindow||!panel->isVisible()||index>=cart.size())return;
                Arr next=cart;
                if(n<=0)next.removeAt(index);
                else {auto l=next.at(index).toObject();l["qty"]=n;next[index]=l;}
                if(next.isEmpty()){cart={};coupon.clear();checkout({});}else quoteCart(next,coupon);
            };
            auto step=[=](QString icon,QString caption,double n){
                auto *b=button(controls,icon,[=]{change(n);});
                b->setAccessibleName(caption+" "+title);b->setToolTip(caption);
                b->setProperty("cartEdit",true);b->setFixedWidth(29);
                b->setStyleSheet("padding:4px;border-radius:4px");
            };
            auto n=line["qty"].toDouble();step("−","Remove one",n-1);
            if(p["unit"]=="kg"){
                auto *weight=new QLineEdit(number(n));weight->setAccessibleName("Weight in kilograms");
                weight->setFixedWidth(63);weight->setStyleSheet("padding:4px");controls->addWidget(weight);
                connect(weight,&QLineEdit::editingFinished,panel,[=]{
                    if(!weight->isModified())return;
                    auto amount=decimal(weight,100000);
                    weight->setText(number(n));
                    if(amount<=0){notice("Enter a positive weight in kilograms.");return;}
                    if(amount!=n)change(amount);
                });
            }else label(controls,number(n))->setWordWrap(false);
            step("+","Add one",n+1);step("×","Remove",0);
        }
        if(!cart.isEmpty()&&quote.isEmpty()){
            label(box,"The cart could not be priced. Refresh the workspace or remove unavailable items.","muted");
            for(int j=0;j<cart.size();++j){
                auto id=cart.at(j)["product_id"];QString title="Unavailable item";
                for(QJsonValue p:data["products"].toArray())if(p["id"]==id)title=p["name"].toString();
                button(box,"Remove "+title,[=]{cart.removeAt(j);if(cart.isEmpty())coupon.clear();checkout(localQuote(cart,coupon));});
            }
        }
        box->addWidget(exchange);box->addWidget(hint);updateMember();
        quote["coupon"]=coupon;
        QLineEdit *code=nullptr;
        if(!text(data.value("tenant")["brand"].toObject(),"couponCode").isEmpty()||!coupon.isEmpty()){
            auto *group=row(box);
            code=new QLineEdit(coupon);code->setPlaceholderText("Coupon code");code->setAccessibleName("Coupon");code->setMaxLength(40);group->addWidget(code,1);
            auto *apply=button(group,"Apply",[=]{if(!cart.isEmpty())quoteCart(cart,code->text().trimmed().toUpper());});
            apply->setProperty("cartEdit",true);connect(code,&QLineEdit::returnPressed,apply,&QPushButton::click);
            if(!coupon.isEmpty())button(box,"Remove coupon "+coupon,[this]{quoteCart(cart,{});},"flat");
        }
        for(auto pair:checkoutTotals(quote)){
            if(quote["items"].toArray().isEmpty()&&pair.first!="Total")continue;
            auto *r=row(box);auto *key=label(r,pair.first);r->addStretch();
            auto *value=label(r,money(pair.second));
            if(pair.first=="Total")for(auto *l:{key,value})l->setStyleSheet("font-weight:700;font-size:16px");
        }
        auto *pay=button(box,"Checkout",[=]{
            if(code&&code->text().trimmed().toUpper()!=coupon){notice("Apply the coupon before checkout.");return;}
            startCheckout(quote);
        },"primary");
        pay->setEnabled(!cart.isEmpty()&&!quote["items"].toArray().isEmpty());pay->setShortcut(QKeySequence("F8"));
        auto holdId=uuid();
        button(box,"Hold cart",[=]{action("hold",{{"name","Cart "+QTime::currentTime().toString("HH:mm:ss")},{"items",cart}},holdId,"Cart held.");})->setEnabled(!cart.isEmpty());
        auto *paper=paperBrowser();paper->setObjectName("salePaper");paper->setAccessibleName("Bill preview");
        paper->setFixedHeight(cart.isEmpty()?145:qBound(195,height()/3,365));
        box->addWidget(paper);
        auto draw=[=]()mutable{
            quote["customer"]=customer->currentIndex()>0?customers.at(customer->currentIndex()-1)["name"].toString():name->text().trimmed();
            quote["footer"]=data.value("tenant")["brand"]["footer"];quote["title"]="Bill";quote["channel"]="Retail POS";
            paper->setHtml(paperHtml(quote,"Unpaid preview"));
        };
        for(auto *e:{phone,name})connect(e,&QLineEdit::textChanged,paper,draw);
        connect(customer,&QComboBox::currentIndexChanged,paper,draw);draw();
        layout->addStretch();
        if(panel->parentWidget()&&panel->parentWidget()->isVisible())panel->show();
    }
#include "checkout.h"
