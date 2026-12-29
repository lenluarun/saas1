    QString inventoryTerm;
    bool lowOnly=false;
    int inventoryOffset=0;

    Obj exactProduct(QString code) const {
        code=itemCode(code);
        if(code.isEmpty())return {};
        Obj match;
        for(QJsonValue item:data["products"].toArray()){
            if(item["barcode"]==code)return item.toObject();
            if(item["sku"].toString().compare(code,Qt::CaseInsensitive)==0)match=item.toObject();
        }
        return match;
    }
    void shelfScanner(QBoxLayout *box){
        label(box,"Stock and shelf lookup","brand");
        auto *entry=field(box,"Product code",{},"Scan a QR code or barcode");
        auto *picture=new QLabel;picture->hide();box->addWidget(picture);
        auto *detail=label(box,"","muted");
        auto *edit=button(box,"Edit shelf or bin",[=]{
            auto product=exactProduct(entry->text());
            if(product.isEmpty())return;
            productId=text(product,"id");showPage("putAway");
        });
        edit->hide();
        auto lookup=[=](QString code){
            auto p=exactProduct(code);
            edit->setVisible(!p.isEmpty()&&screens().contains("putAway"));
            picture->clear();picture->hide();
            if(p.isEmpty()){detail->setText("Product not found.");return;}
            if(!text(p,"image").isEmpty()){picture->show();photo(picture,text(p,"image"),QSize(112,80));}
            double remaining=availableStock(p);
            for(const auto &file:pendingSales())
                for(QJsonValue line:readRequest(file).value("input")["items"].toArray())
                    if(line["product_id"]==p["id"])remaining-=line["qty"].toDouble();
            QStringList summary{text(p,"name")+" · "+money(p["price"].toDouble()),
                "SKU "+text(p,"sku")+" · "+text(p,"barcode"),
                (remaining<=0?QString("Out of stock"):remaining<=p["reorder"].toDouble()?QString("Low stock"):QString("Available"))+
                 " · "+number(qMax(0.,remaining))+" "+text(p,"unit")+(disconnected?" (cached)":"")};
            for(QJsonValue v:localLots()){
                if(v["product_id"]!=p["id"])continue;
                const auto lot=v.toObject();
                auto expiry=text(lot,"expiry").left(10);
                auto until=QDate::fromString(expiry,Qt::ISODate);
                auto daysLeft=stockDate().daysTo(until);
                summary<<"Batch "+text(lot,"batch")+" · "+number(lot["quantity"].toDouble())+
                    (expiry.isEmpty()?"":daysLeft<0?" · EXPIRED "+expiry:daysLeft<=7?" · Expiring soon "+expiry:" · Expires "+expiry);
                double pending=lot["quantity"].toDouble();
                for(QJsonValue b:lot["bins"].toArray()){
                    pending-=b["quantity"].toDouble();
                    summary<<"  "+b["location"].toString()+" · "+number(b["quantity"].toDouble());
                }
                if(pending>0.0005)summary<<"  Unassigned · "+number(pending);
            }
            if(summary.size()==3 && !text(p,"batch").isEmpty())summary<<"Batch "+text(p,"batch");
            detail->setText(summary.join("\n"));
        };
        cameraButton(box,entry,lookup);
        connect(entry,&QLineEdit::returnPressed,entry,[=]{lookup(entry->text());});
        connect(entry,&QLineEdit::textEdited,entry,[=]{edit->hide();detail->clear();});
    }

    void editProduct(Obj product){
        if(str("role")=="floor"){
            auto *box=reset(true);label(box,text(product,"name"),"brand");
            auto *price=field(box,"Selling price (₹)",rupees(product["price"].toDouble()));
            auto id=uuid();
            button(box,"Save price",[=]{
                double n=paiseValue(price);
                if(n<0){notice("Check the price.");return;}
                action("product",{{"id",product["id"]},{"price",n}},id,"Price saved.");
            },"primary");finishForm(box,"Cancel");return;
        }
        for(QJsonValue core:packages)for(QJsonValue form:core["forms"].toArray())
            if(form["action"]=="product"){packageForm(form.toObject(),product);return;}
        notice("Product editing is unavailable.");
    }
    void inventory(){
        auto products=data["products"].toArray();
        auto low=[](QJsonValue p){return availableStock(p.toObject())<=p["reorder"].toDouble();};
        int count=0;
        for(auto p:products)if(low(p))++count;
        auto open=[this](QString id,QString screen){productId=id;showPage(screen);};
        if(screens().contains("receive"))button(actions,"Receive stock",[=]{open({},"receive");});
        for(QJsonValue core:packages)
            for(QJsonValue form:core["forms"].toArray())if(form["parent"]=="inventory")
                button(actions,form["title"].toString(),[=]{packageForm(form.toObject());},"primary");
        auto *box=card(body);
        bool wide=width()>=1060;
        auto *head=wide?static_cast<QBoxLayout*>(row(box)):box;
        auto *tabs=row(head);
        auto filter=[this](bool flag){lowOnly=flag;inventoryOffset=0;showPage("inventory");};
        button(tabs,"All products  "+number(products.size()),[=]{filter(false);},lowOnly?"flat":"primary");
        button(tabs,"Low stock  "+number(count),[=]{filter(true);},lowOnly?"primary":"flat");
        if(wide)head->addStretch();
        auto *search=new QLineEdit(inventoryTerm);search->setPlaceholderText("Search inventory");
        search->setAccessibleName("Search inventory");search->addAction(glyph("search"),QLineEdit::LeadingPosition);
        head->addWidget(search);
        QMap<QString,QStringList> batchLabels;
        for(QJsonValue lot:localLots()){
            if(lot["quantity"].toDouble()<=0)continue;
            auto expiry=lot["expiry"].toString().left(10);
            QString caption=lot["batch"].toString();
            if(!expiry.isEmpty())caption+=(caption.isEmpty()?"":" · ")+expiry;
            if(!caption.isEmpty())batchLabels[lot["product_id"].toString()]<<caption;
        }
        auto *area=new QVBoxLayout;area->setSpacing(9);box->addLayout(area);
        auto update=[=](QString input){
            inventoryTerm=input;
            Arr filtered;
            for(QJsonValue p:products){
                if(lowOnly&&!low(p))continue;
                auto index=p["name"].toString()+" "+p["category"].toString()+" "+p["sku"].toString()+" "+p["barcode"].toString();
                if(index.contains(input.trimmed(),Qt::CaseInsensitive))filtered.append(p);
            }
            if(inventoryOffset>=filtered.size())inventoryOffset=0;
            if(auto *old=area->takeAt(0)){
                old->widget()->hide();old->widget()->deleteLater();delete old;
            }
            auto *pagePanel=new QWidget;
            auto *stack=new QVBoxLayout(pagePanel);stack->setContentsMargins(0,0,0,0);stack->setSpacing(10);area->addWidget(pagePanel);
            auto divider=[=]{
                auto *bar=new QFrame;bar->setFixedHeight(1);
                bar->setStyleSheet(dark()?"background:#5c6054":"background:#dcdcd1");stack->addWidget(bar);
            };
            if(wide){
                auto *h=row(stack);
                label(h,"Product","muted");label(h,"SKU / barcode","muted");
                label(h,"Price","muted");label(h,"Stock","muted");label(h,"Batch / expiry","muted");label(h,"Actions","muted")->setFixedWidth(95);
                h->setStretch(0,4);h->setStretch(1,3);h->setStretch(2,2);h->setStretch(3,2);h->setStretch(4,3);
            }
            if(filtered.isEmpty())label(stack,"No products found.","muted");
            const int chunk=20;
            int end=qMin<int>(inventoryOffset+chunk,filtered.size());
            for(int i=inventoryOffset;i<end;++i){
                auto p=filtered.at(i).toObject();
                divider();
                auto *line=wide?static_cast<QBoxLayout*>(row(stack)):static_cast<QBoxLayout*>(new QVBoxLayout);
                if(!wide)stack->addLayout(line);
                auto *item=row(line);
                auto *pic=new QLabel;pic->setFixedWidth(42);item->addWidget(pic);photo(pic,text(p,"image"),{40,40});
                auto *details=new QVBoxLayout;item->addLayout(details,1);
                label(details,text(p,"name"))->setStyleSheet("font-weight:700");
                label(details,text(p,"category"),"muted");
                auto *sku=new QVBoxLayout;line->addLayout(sku);
                label(sku,text(p,"sku"));auto *barcode=label(sku,text(p,"barcode"),"muted");
                barcode->setTextInteractionFlags(Qt::TextSelectableByMouse);
                auto *labelButton=button(sku,"Label",[=]{productLabel(p);},"flat");
                labelButton->setContextMenuPolicy(Qt::ActionsContextMenu);
                labelButton->addAction("Copy SKU",[=]{if(!waiting&&page=="inventory")QApplication::clipboard()->setText(text(p,"sku"));});
                labelButton->addAction("Copy barcode",[=]{if(!waiting&&page=="inventory")QApplication::clipboard()->setText(text(p,"barcode"));});
                labelButton->addAction("Edit product",[=]{if(!waiting&&page=="inventory")editProduct(p);});
                labelButton->addAction("Show label",[=]{if(!waiting&&page=="inventory")productLabel(p);});
                auto *price=wide?line:row(line);
                label(price,money(p["price"].toDouble())+" / "+text(p,"unit"))->setStyleSheet("font-weight:700");
                label(price,qty(p))->setStyleSheet(low(p)?"color:#d86d37":dark()?"color:#afdeb1":"color:#296348");
                auto batches=batchLabels.value(text(p,"id"));
                if(batches.isEmpty()&&!text(p,"batch").isEmpty())batches<<text(p,"batch");
                if(wide||!batches.isEmpty()){
                    auto *details=label(line,(wide?QString():QString("Batch / expiry · "))+
                        (batches.isEmpty()?QString("—"):batches.join("\n")),"muted");
                    details->setTextInteractionFlags(Qt::TextSelectableByMouse);
                }
                auto *edit=wide?static_cast<QBoxLayout*>(new QVBoxLayout):row(line);
                if(wide)line->addLayout(edit);
                button(edit,str("role")=="floor"?"Edit price":"Edit",[=]{editProduct(p);});
                auto *put=button(edit,"Put away",[=]{open(text(p,"id"),"putAway");});
                if(wide){
                    put->setFixedWidth(95);line->setStretch(0,4);line->setStretch(1,3);line->setStretch(2,2);line->setStretch(3,2);line->setStretch(4,3);
                }
            }
            if(filtered.size()>chunk){
                divider();
                auto *pages=row(stack);
                button(pages,"Previous",[=]{inventoryOffset=qMax(0,inventoryOffset-chunk);showPage("inventory");})->setEnabled(inventoryOffset>0);
                label(pages,number(inventoryOffset+1)+"–"+number(end)+" / "+number(filtered.size()),"muted");
                button(pages,"Next",[=]{inventoryOffset=end;showPage("inventory");})->setEnabled(end<filtered.size());
            }
        };
        update(inventoryTerm);
        connect(search,&QLineEdit::textChanged,search,[=](QString term){inventoryOffset=0;update(term);});
    }
