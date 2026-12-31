#include "stockDownloads.h"
    QSet<QString> pickedStock;
    Arr currentProducts(bool selected=false) const{
        Arr result;
        for(QJsonValue item:data["products"].toArray()){
            auto p=item.toObject();
            if(selected){
                if(pickedStock.contains(text(p,"id")))result.append(p);
                continue;
            }
            if(lowOnly&&availableStock(p)>p["reorder"].toDouble())continue;
            auto index=text(p,"name")+" "+text(p,"category")+" "+text(p,"sku")+" "+text(p,"barcode");
            if(index.contains(inventoryTerm.trimmed(),Qt::CaseInsensitive))result.append(p);
        }
        return result;
    }
    void scanProduct(Obj form){
        auto *box=reset(true);label(box,"Scan to add or edit","brand");
        auto *value=field(box,"Product code",{},"Scan or enter a barcode");
        auto find=[=](QString raw){
            auto code=itemCode(raw);
            if(code.isEmpty()||code.size()>128){notice("Check the barcode.");return;}
            auto product=exactProduct(code);
            if(!product.isEmpty()){editProduct(product);return;}
            if(form.isEmpty()){notice("Product not found.");return;}
            packageForm(form);
            for(auto *field:scroll->widget()->findChildren<QLineEdit*>())
                if(field->accessibleName()=="Barcode")field->setText(code);
        };
        cameraButton(box,value,find);
        auto *open=button(box,"Continue",[=]{find(value->text());},"primary");
        connect(value,&QLineEdit::returnPressed,open,&QPushButton::click);
        finishForm(box,"Cancel");value->setFocus();
    }
    void stockImport(){
        if(!screens().contains("inventory")||(!owner()&&str("role")!="manager"))return;
        auto *box=reset(true);label(box,"Import items","brand");
        label(box,"Choose CSV, Excel or JSON with name, sku, barcode, price and stock. Use rupees and tax percentages. Review up to 500 rows before saving.","muted");
        auto *edit=new QPlainTextEdit;edit->setAccessibleName("Import preview");edit->setMinimumHeight(180);
        edit->setPlaceholderText("Paste JSON or choose a file");
        button(box,"Choose file",[=]{
            auto path=QFileDialog::getOpenFileName(this,"Inventory",{},"Inventory (*.csv *.xlsx *.json)");
            if(path.isEmpty())return;
            QFile file(path);
            if(!file.open(QIODevice::ReadOnly)){notice("Could not open this file.");return;}
            auto bytes=file.read(1000001);QString error;
            auto format=QFileInfo(path).suffix().toLower();
            if(path.startsWith("content:"))format=bytes.startsWith("PK")?"xlsx":bytes.trimmed().startsWith("[")?"json":"csv";
            auto items=StockFiles::parse(bytes,format,error);
            if(items.isEmpty()){notice(error);return;}
            edit->setPlainText(QString::fromUtf8(QJsonDocument(items).toJson(QJsonDocument::Compact)));
            notice(number(items.size())+" items ready to review.");
        });
        auto *samples=row(box);
        for(const auto &type:{QString("basic"),QString("detailed")}){
            button(samples,type=="basic"?"Basic JSON":"Detailed JSON",[=]{
                const auto name="products-"+type;
                QFile file(":/samples/"+name+".json");
                if(!file.open(QIODevice::ReadOnly)){notice("Sample unavailable.");return;}
                saveExport(name,"json",file.readAll());
            });
        }
        label(box,"Download sample files above. Prices are in rupees. Review the example tax rates before importing.","muted");
        box->addWidget(edit);auto id=uuid();
        button(box,"Import products",[=]{
            QString error;auto items=StockFiles::parse(edit->toPlainText().toUtf8(),"json",error);
            if(items.isEmpty()){notice(error);return;}
            action("importProducts",{{"rows",items}},id,number(items.size())+" products imported.");
        },"primary");finishForm(box,"Cancel");
    }
    void starterStock(){
        if(!owner()||!data.value("testCatalog").toBool())return;
        auto *box=reset(true);label(box,"Starter catalog","brand");
        label(box,"This replaces the test inventory with 50 sample products. Confirm by entering the workspace ID shown below.");
        label(box,str("tenant"),"muted")->setTextInteractionFlags(Qt::TextSelectableByMouse);
        auto *value=field(box,"Workspace ID");auto op=uuid();
        button(box,"Load starter catalog",[=]{
            if(value->text().trimmed()!=str("tenant")){notice("Check the workspace ID.");return;}
            action("starter",{{"confirm",str("tenant")}},op,"Starter catalog loaded.");
        },"primary");
        if(data.value("canUndoCatalog").toBool())
            button(box,"Restore previous catalog",[=]{action("undoStarter",{},op,"Inventory restored.");});
        finishForm(box,"Cancel");
    }
    void stockBatches(Obj p){
        auto display=[=](QJsonValue lots){
            auto *box=reset(true);label(box,"Batches","brand");label(box,text(p,"name"));
            int count=0;
            for(QJsonValue lot:lots.toArray()){
                if(lot["product_id"]!=p["id"])continue;
                ++count;auto expiry=lot["expiry"].toString().left(10);auto date=QDate::fromString(expiry,Qt::ISODate);
                auto *group=card(box,lot["batch"].toString());double left=lot["quantity"].toDouble();
                label(group,number(left)+" "+text(p,"unit")+" · "+(expiry.isEmpty()?"No expiry":
                      (date<stockDate()?"Expired ":stockDate().daysTo(date)<=7?"Expiring soon ":"Expires ")+expiry));
                for(QJsonValue bin:lot["bins"].toArray()){
                    left-=bin["quantity"].toDouble();label(group,bin["location"].toString()+" · "+number(bin["quantity"].toDouble()));
                }
                if(left>0.0005)label(group,"Unassigned · "+number(left),"muted");
            }
            if(!count)label(box,"No batches found.","muted");
            for(QString key:{"receive","putAway"})if(screens().contains(key))
                button(box,titles[key],[=]{productId=text(p,"id");showPage(key);},key=="receive"?"primary":"");
            finishForm(box);
        };
        if(disconnected||str("storage")=="local"||!pendingEdits().isEmpty()){display(localLots());return;}
        api("/lots/"+QUrl::toPercentEncoding(text(p,"id")),{},display);
    }
    void inventoryActions(){
        auto *bar=new QVBoxLayout;actions->addLayout(bar);bar->setSpacing(9);
        const int usable=width()-(width()>760?railWidth():0)-(paperPane&&width()>=1050?paperPane->width():0)-70;
        const bool narrow=usable<365;
        auto band=[=]()->QBoxLayout*{if(narrow)return bar;auto *r=row(bar);r->addStretch();return r;};
        auto *first=band();
        Obj form;
        for(QJsonValue core:packages)for(QJsonValue v:core["forms"].toArray())
            if(v["parent"]=="inventory"&&v["action"]=="product")form=v.toObject();
        if(!form.isEmpty()||str("role")=="floor")button(first,"Scan to add or edit",[=]{scanProduct(form);});
        if(owner()&&data.value("testCatalog").toBool())button(first,"Starter catalog",[this]{starterStock();});
        if(!narrow&&usable<685&&first->count()>1)first=band();
        if(!form.isEmpty())button(first,"Import items",[this]{stockImport();});
        auto *qr=button(first,"Download QR codes",[this]{stockDownloads(currentProducts(),currentProducts(true));});
        qr->setEnabled(!data["products"].toArray().isEmpty());
        qr->setIcon(glyph("download"));
        if(width()>=1200){
            for(int i=0;i<first->count();++i)if(auto *w=first->itemAt(i)->widget())w->setStyleSheet("font-size:12px;padding:9px 14px;");
        }
        auto *second=band();
        auto *save=new QComboBox;save->setAccessibleName("Export items");save->addItem("Export items");
        if(width()>=1200)save->setFixedWidth(128);
        save->addItem("CSV","csv");save->addItem("Excel","xlsx");save->addItem("JSON","json");second->addWidget(save);
        connect(save,&QComboBox::activated,save,[=](int index){
            if(index<1||waiting||page!="inventory"||!screens().contains("inventory"))return;
            auto suffix=save->itemData(index).toString();save->setCurrentIndex(0);
            auto list=currentProducts();if(list.isEmpty()){notice("No products match this search.");return;}
            saveExport("inventory-items",suffix,StockFiles::encode(list,suffix));
        });
        if(!form.isEmpty()){
            auto *add=button(second,"Add product",[=]{packageForm(form);},"primary");add->setIcon(glyph("plus"));
        }
    }
