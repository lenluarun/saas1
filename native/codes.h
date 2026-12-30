    static QImage codeImage(QString value,int side,ZXing::BarcodeFormat format=ZXing::BarcodeFormat::QRCode){
        if(value.isEmpty()||value.size()>3000)return {};
        try{
            const bool qr=format==ZXing::BarcodeFormat::QRCode;
            ZXing::MultiFormatWriter writer(format);
            writer.setMargin(qr?4:16);
            if(qr)writer.setEncoding(ZXing::CharacterSet::UTF8);
            auto bits=writer.encode(value.toStdString(),side,qr?side:side/5);
            QImage img(bits.width(),bits.height(),QImage::Format_Grayscale8);
            if(img.isNull())return {};
            for(int y=0;y<img.height();y++){
                auto *row=img.scanLine(y);
                for(int x=0;x<img.width();x++)row[x]=bits.get(x,y)?0:255;
            }
            return img;
        }catch(const std::exception &){return {};}
    }
    void showCode(QBoxLayout *box,QString value,QString title){
        auto previewImage=codeImage(value,qBound(168,width()-110,280));
        if(previewImage.isNull()){label(box,"QR code unavailable.");return;}
        auto *view=new QLabel;
        view->setAlignment(Qt::AlignCenter);view->setAccessibleName("QR code");
        view->setPixmap(QPixmap::fromImage(previewImage));box->addWidget(view);
        button(box,"Save QR code",[=]{
            auto large=codeImage(value,1024);
            QByteArray png;QBuffer file(&png);
            if(!file.open(QIODevice::WriteOnly)||!large.save(&file,"PNG")||decodeCode(large)!=value){
                notice("Could not verify the QR code.");return;
            }
            saveExport(title,"png",png);
        });
    }
    void productLabel(const Obj p){
        auto *box=reset(true);
        label(box,text(p,"name"),"brand");
        label(box,text(p,"sku")+" · "+money(p["price"].toDouble()));
        auto type=text(p,"symbology");
        auto format=type=="ean13"?ZXing::BarcodeFormat::EAN13:type=="upca"?
                    ZXing::BarcodeFormat::UPCA:ZXing::BarcodeFormat::Code128;
        auto code=text(p,"barcode");
        auto linear=codeImage(code,640,format);
        if(!linear.isNull()){
            auto *view=new QLabel;view->setAlignment(Qt::AlignCenter);
            view->setPixmap(QPixmap::fromImage(linear.scaledToWidth(qBound(180,width()-110,300))));
            box->addWidget(view);
            button(box,"Save barcode",[=]{
                QByteArray bytes;QBuffer file(&bytes);file.open(QIODevice::WriteOnly);
                if(linear.save(&file,"PNG"))saveExport(text(p,"sku")+"-barcode","png",bytes);
                else notice("Barcode unavailable.");
            });
        }
        label(box,code);
        auto *copies=width()<440?box:static_cast<QBoxLayout*>(row(box));
        for(QString key:{"sku","barcode"})button(copies,key=="sku"?"Copy SKU":"Copy barcode",[=]{
            QApplication::clipboard()->setText(text(p,key));notice("Copied.");
        });
        showCode(box,"item:"+code,text(p,"sku")+"-qr");
        finishForm(box);
    }
    void packingSlip(const Obj order){
        auto ref=text(order,"reference"),tracking=text(order,"tracking");
        api("/tokens/order/"+QUrl::toPercentEncoding(text(order,"id")),{},[=](QJsonValue v){
            auto token=v["token"].toString();
            auto linear=codeImage(tracking,800,ZXing::BarcodeFormat::Code128);
            auto url=str("storage")=="local"?tracking:origin+"/track/"+token;
            auto qr=codeImage(url,340);
            if(token.isEmpty()||decodeCode(qr)!=url||decodeCode(linear)!=tracking){
                notice("Could not verify shipping codes.");return;
            }
            QByteArray bytes;QBuffer file(&bytes);file.open(QIODevice::WriteOnly);
            {
                QPdfWriter pdf(&file);pdf.setResolution(144);pdf.setPageSize(QPageSize(QPageSize::A4));
                pdf.setPageMargins(QMarginsF(14,14,14,14),QPageLayout::Millimeter);
                QPainter painter(&pdf);
                if(!painter.isActive()){notice("Unable to create packing slip.");return;}
                int y=0;
                auto line=[&](QString value,int size=23,bool bold=false){
                    QFont font("DM Sans");font.setPixelSize(size);font.setBold(bold);painter.setFont(font);
                    int flags=Qt::AlignTop|Qt::AlignLeft|Qt::TextWrapAnywhere|Qt::TextWordWrap;
                    QRect area(0,0,pdf.width(),pdf.height());
                    int h=painter.boundingRect(area,flags,value).height()+14;
                    if(y+h>pdf.height()){pdf.newPage();y=0;}
                    painter.drawText(QRect(0,y,pdf.width(),h),flags,value);y+=h;
                };
                line(str("name"),34,true);line(ref+"   ·   Packing slip",26,true);
                line(text(order,"customer"));line(text(order,"address"));
                painter.drawImage(0,y,linear);y+=linear.height()+5;line(tracking);
                painter.drawImage(0,y,qr);y+=qr.height()+5;line(str("storage")=="local"?"Scan to pack this order":"Track this order",19);
                line("Items",26,true);
                for(QJsonValue part:order["items"].toArray()){
                    auto name=part["product_id"].toString();
                    for(QJsonValue p:data["products"].toArray())
                        if(p["id"]==part["product_id"]){name=p["name"].toString();break;}
                    line(number(part["qty"].toDouble())+" × "+name);
                }
            }
            saveExport(ref+"-shipping","pdf",bytes);
        });
    }
