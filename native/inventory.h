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
    static QString expiryLabel(QString expiry,QDate day){
        if(expiry.isEmpty())return {};
        auto until=QDate::fromString(expiry,Qt::ISODate);
        if(!until.isValid())return " · Check expiry date";
        const auto left=day.daysTo(until);
        return (left<0?" · EXPIRED ":left<=7?" · Expiring soon ":" · Expires ")+expiry;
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
                summary<<"Batch "+text(lot,"batch")+" · "+number(lot["quantity"].toDouble())+
                    expiryLabel(expiry,stockDate());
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

    QString productPaper(const Obj &p) const {
        auto esc=[&](QString key){return text(p,key).toHtmlEscaped();};
        QString html="<div style='color:#21231e'><h2>"+(esc("name").isEmpty()?QString("New product"):esc("name"))+"</h2>";
        if(!esc("category").isEmpty())html+="<p>"+esc("category")+"</p>";
        if(p["price"].isDouble())html+="<h1>"+money(p["price"].toDouble())+"</h1>";
        html+="<hr><table width='100%' cellpadding='5'>";
        auto add=[&](QString key,QString val){
            if(!val.isEmpty())html+="<tr><td>"+key+"</td><td align='right'><b>"+val.toHtmlEscaped()+"</b></td></tr>";
        };
        add("SKU",text(p,"sku"));add("Barcode",text(p,"barcode"));
        if(p["stock"].isDouble())add("Stock",number(p["stock"].toDouble())+" "+p["unit"].toString("ea"));
        if(p.contains("stockDay"))add("Available",qty(p));
        if(p["regular"].isDouble())add("Regular price",money(p["regular"].toDouble()));
        if(p["tax"].isDouble())add("Tax",number(p["tax"].toDouble()/100)+"%");
        add("HSN / SAC",text(p,"hsn"));add("Shelf",text(p,"location"));
        add("Batch",text(p,"batch"));add("Expiry",text(p,"expiry").left(10));
        return html+"</table></div>";
    }
    void editProduct(Obj product){
        if(str("role")=="floor"){
            auto *box=reset(true);label(box,text(product,"name"),"brand");
            auto *price=field(box,"Selling price (₹)",rupees(product["price"].toDouble()));
            auto *view=sidePaper("productDraft","Product preview");
            auto draw=[=]()mutable{
                double value=paiseValue(price);
                product["price"]=value<0?QJsonValue():QJsonValue(value);
                view->setHtml(productPaper(product));
            };
            connect(price,&QLineEdit::textChanged,view,draw);draw();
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
#include "inventoryTools.h"
    void inventory(){
        auto products=data["products"].toArray();
        auto low=[](QJsonValue p){return availableStock(p.toObject())<=p["reorder"].toDouble();};
        int count=0;
        for(auto p:products)if(low(p))++count;
        QSet<QString> ids;
        for(QJsonValue p:products)ids.insert(p["id"].toString());
        pickedStock.intersect(ids);
        auto *view=sidePaper("stockPaper","Product details");
        inventoryActions();
        if(width()>=1180)body->addSpacing(2);
        auto *box=card(body);
        bool wide=width()>=1490;
        if(wide){box->setContentsMargins(0,20,0,14);box->setSpacing(12);}
        auto *head=wide?static_cast<QBoxLayout*>(row(box)):box;
        if(wide)head->setContentsMargins(21,0,21,0);
        auto *tabs=width()<380?head:static_cast<QBoxLayout*>(row(head));
        tabs->setSpacing(2);
        auto filter=[this](bool flag){lowOnly=flag;inventoryOffset=0;showPage("inventory");};
        button(tabs,"All products  "+number(products.size()),[=]{filter(false);},lowOnly?"flat":"primary");
        button(tabs,"Low stock  "+number(count),[=]{filter(true);},lowOnly?"primary":"flat");
        for(int i=0;i<tabs->count();++i)if(auto *w=tabs->itemAt(i)->widget())
            w->setStyleSheet("font-size:12px;padding:5px 10px;border:0;");
        if(wide)head->addStretch();
        auto *search=new QLineEdit(inventoryTerm);search->setPlaceholderText("Search inventory");
        search->setAccessibleName("Search inventory");search->addAction(glyph("search"),QLineEdit::LeadingPosition);
        if(wide){search->setFixedWidth(176);search->setStyleSheet("font-size:12px;padding:8px 7px;");}
        head->addWidget(search);
        QMap<QString,QStringList> batchLabels;
        for(QJsonValue lot:localLots()){
            if(lot["quantity"].toDouble()<=0)continue;
            auto expiry=lot["expiry"].toString().left(10);
            QString caption=lot["batch"].toString();
            if(caption=="OPEN")caption="—";
            caption+="\n"+(expiry.isEmpty()?"No expiry":expiry);
            if(!caption.isEmpty())batchLabels[lot["product_id"].toString()]<<caption;
        }
        auto *area=new QVBoxLayout;area->setSpacing(9);box->addLayout(area);
        auto update=[=](QString input){
            inventoryTerm=input;
            Arr filtered=currentProducts();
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
            auto *picked=new QWidget;stack->addWidget(picked);
            auto *tools=new QBoxLayout(width()<675?QBoxLayout::TopToBottom:QBoxLayout::LeftToRight,picked);
            tools->setContentsMargins(wide?21:0,0,wide?21:0,0);
            auto *summary=label(tools,"");
            button(tools,"Download selected",[=]{stockDownloads(filtered,currentProducts(true));});
            button(tools,"Clear selection",[this]{pickedStock.clear();showPage("inventory");},"flat");
            auto *header=new QFrame;stack->addWidget(header);
            header->setObjectName("stockHead");header->setStyleSheet(dark()?"QFrame#stockHead{background:#363933}":"QFrame#stockHead{background:#f7f6f0;border-top:1px solid #b5b6aa;border-bottom:1px solid #b5b6aa}");
            auto *h=new QHBoxLayout(header);h->setContentsMargins(wide?21:0,4,wide?21:0,3);h->setSpacing(8);
            auto *check=new QCheckBox;check->setFixedWidth(26);check->setAccessibleName("Select all filtered products");
            h->addWidget(check);check->setEnabled(!filtered.isEmpty());
            auto align=[](QBoxLayout *r){
                r->setStretch(1,19);r->setStretch(2,17);r->setStretch(3,11);r->setStretch(4,7);r->setStretch(5,12);
            };
            if(wide){
                for(QString name:{"Product","SKU / barcode","Price","Stock","Batch / expiry","Actions"}){
                    auto *title=label(h,name,"muted");title->setStyleSheet("font-size:11px;font-weight:600");
                    if(name=="Actions")title->setFixedWidth(274);
                }
                align(h);
            }else label(h,"Select all filtered products","muted");
            auto selected=[=]{
                int selectedCount=0;
                for(QJsonValue p:filtered)if(pickedStock.contains(p["id"].toString()))++selectedCount;
                check->setCheckState(!selectedCount?Qt::Unchecked:selectedCount==filtered.size()?Qt::Checked:Qt::PartiallyChecked);
                picked->setVisible(!pickedStock.isEmpty());summary->setText(number(pickedStock.size())+" selected");
            };
            selected();
            connect(check,&QCheckBox::clicked,pagePanel,[=](bool flag){
                for(QJsonValue p:filtered){
                    auto id=p["id"].toString();
                    if(flag)pickedStock.insert(id);else pickedStock.remove(id);
                }
                showPage("inventory");
            });
            if(filtered.isEmpty()){
                label(stack,"No products found.","muted")->setIndent(wide?21:0);
                view->setPlainText("No matching products.");
            }else view->setHtml(productPaper(filtered.at(inventoryOffset).toObject()));
            const int chunk=20;
            int end=qMin<int>(inventoryOffset+chunk,filtered.size());
            for(int i=inventoryOffset;i<end;++i){
                auto p=filtered.at(i).toObject();
                if(i>inventoryOffset)divider();
                auto *panel=new WorkspaceRow;stack->addWidget(panel);
                panel->setAccessibleName(text(p,"name"));
                panel->preview=[=]{if(panel->isVisible())view->setHtml(productPaper(p));};
                auto *line=new QBoxLayout(wide?QBoxLayout::LeftToRight:QBoxLayout::TopToBottom,panel);
                line->setContentsMargins(wide?21:0,3,wide?21:0,3);line->setSpacing(8);
                auto *choice=new QCheckBox;auto id=text(p,"id");
                choice->setAccessibleName("Select "+text(p,"name"));choice->setChecked(pickedStock.contains(id));
                choice->setFixedWidth(26);line->addWidget(choice);
                connect(choice,&QCheckBox::toggled,panel,[=](bool on){
                    panel->preview();
                    if(on)pickedStock.insert(id);else pickedStock.remove(id);
                    selected();
                });
                auto *item=row(line);auto *pic=new QLabel;pic->setFixedWidth(36);item->addWidget(pic);
                pic->setPixmap(glyph("inventory").pixmap(18,18));
                pic->setStyleSheet(dark()?"background:#373934;border-radius:6px":"background:#f4f4f1;border-radius:6px");
                photo(pic,text(p,"image"),{36,36});
                auto *detail=new QVBoxLayout;item->addLayout(detail,1);detail->setSpacing(1);
                label(detail,text(p,"name"))->setStyleSheet("font-weight:600;font-size:12px");
                label(detail,text(p,"category"),"muted")->setStyleSheet("font-size:11px");
                auto *sku=new QVBoxLayout;sku->setSpacing(1);line->addLayout(sku);
                label(sku,text(p,"sku"))->setStyleSheet("font-size:12px");
                auto *code=label(sku,text(p,"barcode"),"muted");code->setStyleSheet("font-size:11px");
                code->setTextInteractionFlags(Qt::TextSelectableByMouse);
                auto live=[=]{return panel->isVisible()&&page=="inventory"&&!waiting&&screens().contains("inventory")
                                    &&data["products"].toArray().contains(p);};
                auto open=[=]{if(live())productLabel(p);};
                auto *link=button(sku,wide?"QR / copy / download":"QR / download",open,"flat");
                link->setStyleSheet("text-align:left;font-size:11px;padding:0;min-height:14px;font-weight:600");
                auto *price=wide?line:static_cast<QBoxLayout*>(row(line));
                label(price,money(p["price"].toDouble())+" / "+text(p,"unit"))->setStyleSheet("font-size:12px;font-weight:700");
                auto *stock=row(price);
                auto *count=label(stock,qty(p));count->setSizePolicy(QSizePolicy::Maximum,QSizePolicy::Maximum);count->setFixedHeight(20);
                count->setStyleSheet(QString("font-size:11px;padding:2px 4px;")+(low(p)?"color:#8b4211;background:#fff0db":
                      dark()?"color:#afdeb1;background:#274737":"color:#296348;background:#eff6ec"));
                stock->addStretch();
                auto batches=batchLabels.value(id);
                if(batches.isEmpty())batches<<(text(p,"batch").isEmpty()||p["batch"]=="OPEN"?"—":text(p,"batch"))+
                    QString("\n")+(text(p,"expiry").isEmpty()?"No expiry":text(p,"expiry").left(10));
                auto *history=label(line,batches.join("\n"),"muted");history->setStyleSheet("font-size:11px");
                auto *widgets=new QWidget;line->addWidget(widgets);
                auto *controls=new QBoxLayout(width()<490?QBoxLayout::TopToBottom:QBoxLayout::LeftToRight,widgets);
                controls->setContentsMargins(0,0,0,0);controls->setSpacing(7);
                auto small=[=](QString title,Action handler){
                    auto *b=button(controls,title,[=]{if(live())handler();});
                    if(width()>=490)b->setStyleSheet("font-size:11px;padding:4px 8px;min-height:17px;");
                    return b;
                };
                auto *tag=small(width()<490?"Label":"",open);
                tag->setAccessibleName("Label");tag->setToolTip("Print label for "+text(p,"name"));
                tag->setIcon(glyph("barcode"));
                if(wide)tag->setStyleSheet("border:1px solid #b5b6aa;border-radius:6px;padding:4px;min-height:17px;");
                panel->addAction("Show label",open);
                panel->addAction("Copy SKU",[=]{if(live())QApplication::clipboard()->setText(text(p,"sku"));});
                panel->addAction("Copy barcode",[=]{if(live())QApplication::clipboard()->setText(text(p,"barcode"));});
                if(screens().contains("putAway")){
                    auto move=[=]{if(live()){productId=id;showPage("putAway");}};
                    small("Put away",move);panel->addAction("Put away",move);
                }
                if(screens().contains("receive")){
                    auto batches=[=]{if(live())stockBatches(p);};small("Batches",batches);panel->addAction("Batches",batches);
                }
                auto change=[=]{if(live())editProduct(p);};
                small(str("role")=="floor"?"Edit price":"Edit",change);panel->addAction("Edit product",change);
                tag->setContextMenuPolicy(Qt::ActionsContextMenu);tag->addActions(panel->actions());
                if(width()>=490)controls->addStretch();
                if(wide){widgets->setFixedWidth(274);align(line);}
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
