    using StockOutput=QPair<QString,QByteArray>;
    static StockOutput stockDownload(Arr products,QString format,const std::shared_ptr<std::atomic_bool> &cancel){
        if(products.isEmpty()||products.size()>500||cancel->load())return {};
        const bool all=format=="all",print=all||format=="pdf";
        QMap<QString,QByteArray> files;QByteArray pdf;
        QBuffer target(&pdf);target.open(QIODevice::WriteOnly);
        {
            QPdfWriter writer(&target);QPainter sheet;
            if(print){
                writer.setPageSize(QPageSize(QPageSize::A4));writer.setResolution(300);
                writer.setPageMargins({10,10,10,10});writer.setTitle("Inventory labels");
                if(!sheet.begin(&writer))return {};
            }
            int pos=0;qsizetype length=0;
            for(QJsonValue p:products){
                if(cancel->load()||length>64000000)return {};
                auto code=p["barcode"].toString();auto payload="item:"+code;
                auto qr=codeImage(payload,512);
                if(code.isEmpty()||qr.isNull()||decodeCode(qr)!=payload)return {};
                auto id=QString::number(pos+1).rightJustified(3,'0')+"-"+p["sku"].toString().left(48).replace(QRegularExpression("[^A-Za-z0-9_-]"),"-");
                auto png=[&](QString path,const QImage &image){
                    QBuffer file(&files[path]);file.open(QIODevice::WriteOnly);
                    if(!image.save(&file,"PNG"))return false;
                    length+=file.size();return true;
                };
                if((all||format=="png")&&!png(id+"-qr.png",qr))return {};
                if(all||format=="svg"){
                    auto img=codeImage(payload,1);
                    if(img.isNull())return {};
                    auto width=QByteArray::number(img.width());
                    QByteArray svg="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 "+width+" "+width+"\" width=\"512\" height=\"512\" shape-rendering=\"crispEdges\"><rect width=\"100%\" height=\"100%\" fill=\"white\"/><path d=\"";
                    for(int y=0;y<img.height();++y){
                        auto line=img.constScanLine(y);
                        for(int x=0;x<img.width();++x)if(!line[x]){
                            int start=x;while(x+1<img.width()&&!line[x+1])++x;
                            auto size=QByteArray::number(x-start+1);
                            svg+="M"+QByteArray::number(start)+" "+QByteArray::number(y)+"h"+size+"v1h-"+size+"z";
                        }
                    }
                    svg+="\"/></svg>";length+=svg.size();files[id+"-qr.svg"]=svg;
                }
                if(print||format=="label"){
                    QImage tag(900,440,QImage::Format_RGB32);tag.fill(Qt::white);
                    QPainter paint(&tag);paint.setPen(Qt::black);
                    paint.drawImage(QRect(10,20,400,400),qr);
                    auto line=[&](int y,QString value,int size,bool bold){
                        QFont font;font.setPixelSize(size);font.setBold(bold);paint.setFont(font);
                        paint.drawText(425,y,paint.fontMetrics().elidedText(value,Qt::ElideRight,455));
                    };
                    line(100,p["name"].toString(),40,true);line(175,p["sku"].toString(),30,false);
                    line(265,money(p["price"].toDouble())+" / "+p["unit"].toString(),43,true);
                    line(345,code,28,false);paint.end();
                    if((all||format=="label")&&!png(id+"-price.png",tag))return {};
                    if(print){
                        if(pos&&!(pos%15)&&!writer.newPage())return {};
                        int w=writer.width()/3,h=writer.height()/5;
                        sheet.drawImage(QRect((pos%3)*w,(pos%15/3)*h,w,w*440/900),tag);
                    }
                }
                ++pos;
            }
            if(print&&!sheet.end())return {};
        }
        if(cancel->load())return {};
        if(print)files["labels.pdf"]=pdf;
        if(all)for(QString suffix:{"csv","json","xlsx"})files["inventory."+suffix]=StockFiles::encode(products,suffix);
        if(files.isEmpty())return {};
        if(files.size()==1)return {QFileInfo(files.firstKey()).suffix(),files.first()};
        return {"zip",StockFiles::archive(files)};
    }
    void stockDownloads(Arr filtered,Arr selected){
        if(!screens().contains("inventory"))return;
        auto *box=reset(true);label(box,"Download QR codes","brand");
        auto *scope=new QComboBox;scope->setAccessibleName("Products to download");box->addWidget(scope);
        auto add=[&](QString name,Arr list){
            if(!list.isEmpty())scope->addItem(name+" ("+number(list.size())+")",list);
        };
        add("All inventory",data["products"].toArray());add("Filtered results",filtered);add("Selected items",selected);
        if(!selected.isEmpty())scope->setCurrentIndex(scope->count()-1);
        label(box,"Choose up to 500 items per download. ZIP includes QR images, price labels, A4 PDF, Excel, CSV and JSON.","muted");
        auto make=[=](QString format,QString caption){
            button(box,caption,[=]{
                auto list=scope->currentData().toJsonArray();
                if(list.isEmpty()||list.size()>500){notice("Select between 1 and 500 products.");return;}
                auto stop=std::make_shared<std::atomic_bool>(false);
                auto *dialog=new QProgressDialog("Preparing files…","Cancel download",0,0,this);
                dialog->setWindowModality(Qt::WindowModal);dialog->setMinimumDuration(0);dialog->show();
                auto *watch=new QFutureWatcher<StockOutput>(this);auto current=profile;
                connect(dialog,&QProgressDialog::canceled,this,[=]{stop->store(true);});
                connect(scope,&QObject::destroyed,watch,[=]{stop->store(true);});
                connect(watch,&QFutureWatcher<StockOutput>::finished,this,[=]{
                    dialog->close();dialog->deleteLater();watch->deleteLater();
                    if(stop->load()||profile!=current||!screens().contains("inventory"))return;
                    auto result=watch->result();
                    if(result.second.isEmpty()){notice("Could not verify the labels. Check barcodes or select fewer items.");return;}
                    saveExport("stock-labels",result.first,result.second);
                });
                watch->setFuture(QtConcurrent::run([=]{return stockDownload(list,format,stop);}));
            },format=="all"?"primary":"");
        };
        make("all","Download everything · ZIP");make("pdf","Print-ready labels · PDF");
        make("png","QR codes · PNG");make("svg","QR codes · SVG");make("label","Price labels · PNG");
        finishForm(box);
    }
