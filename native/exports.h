    void saveExport(QString name,QString suffix,QByteArray bytes){
#ifdef BM_INTEGRATION_TEST
        QDir target(QDir::currentPath());
#elif defined(Q_OS_IOS) || defined(Q_OS_ANDROID)
        QDir target(QStandardPaths::writableLocation(QStandardPaths::AppDataLocation)+"/Documents");
#else
        QDir target(QStandardPaths::writableLocation(QStandardPaths::DownloadLocation));
#endif
        name=name.left(64).replace(QRegularExpression("[^a-zA-Z0-9_-]"),"-");
        auto path=target.filePath("Lenlu-"+name+"-"+uuid().left(8)+"."+suffix);
        QSaveFile out(path);
        if(bytes.isEmpty()||!target.mkpath(".")||!out.open(QIODevice::WriteOnly)||
           !out.setPermissions(QFileDevice::ReadOwner|QFileDevice::WriteOwner)||out.write(bytes)!=bytes.size()||!out.commit()){
            notice("Export failed. Check available storage.");return;
        }
        notice("Saved "+QDir::toNativeSeparators(path));
    }
    void exportReceipt(Obj sale,QString paper,bool printer,QString queue={}){
        if(printer&&paper=="A4"){notice("Choose 58mm or 80mm for ESC/POS.");return;}
        api("/tokens/receipt/"+QUrl::toPercentEncoding(text(sale,"id")),{},[=](QJsonValue v){
            auto token=v["token"].toString();
            if(token.isEmpty()){notice("Receipt unavailable.");return;}
            auto url=origin+"/api/public/receipt/"+QUrl::toPercentEncoding(token)+
                (printer?"?format=escpos&width=":"/pdf?width=")+paper;
            if(str("storage")=="sheets")url=origin+"/api/native/document/receipt/"+QUrl::toPercentEncoding(token)+
                (printer?"?format=escpos&width=":"?width=")+paper;
            downloadDocument(url,text(sale,"reference")+"-"+paper,printer,queue);
        });
    }
    void downloadDocument(QString url,QString name,bool printer=false,QString queue={}){
        QNetworkRequest request{QUrl(url)};
        if(url.startsWith(origin+"/api/native/document/"))request.setRawHeader("X-BM-Client","native");
        request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
        request.setTransferTimeout(30000);
        auto *reply=net.get(request);busy(true);notice("Preparing document…");
        connect(reply,&QNetworkReply::finished,this,[=]{
            reply->deleteLater();busy(false);
            auto bytes=reply->readAll();
            if(reply->error()||reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=200||
               !(printer?bytes.startsWith("\x1b@"):bytes.startsWith("%PDF-"))){
                notice("Document export unavailable.");return;
            }
#ifdef Q_OS_WIN
            if(!queue.isEmpty()){
                auto result=std::make_shared<bool>(false);
                auto *worker=QThread::create([=]{*result=spoolReceipt(queue,bytes);});
                busy(true);notice("Sending to "+queue+"…");
                connect(worker,&QThread::finished,this,[=]{
                    busy(false);
                    notice(*result?"Sent to "+queue:"Print failed. Check the queue before retrying.");
                });
                connect(worker,&QThread::finished,worker,&QObject::deleteLater);
                worker->start();return;
            }
#endif
            saveExport(name,printer?"bin":"pdf",bytes);
        });
    }
    void csvFile(QString name,QList<QStringList> rows){
        QByteArray bytes;
        for(auto row:rows){
            for(QString &cell:row){
                // Neutralize spreadsheet formulas from user-entered text.
                if(cell.contains(QRegularExpression("^\\s*[=+@-]"))&&!cell.contains(QRegularExpression("^-\\d+([.]\\d+)?$")))cell.prepend("'");
                cell="\""+cell.replace("\"","\"\"")+"\"";
            }
            bytes+=row.join(",").toUtf8()+"\r\n";
        }
        saveExport(name,"csv",bytes);
    }
    static double netTotal(QJsonValue sale){
        return sale["status"]=="Refunded"?0:sale["total"].toDouble()-sale["refundTotal"].toDouble();
    }
    static QString rupees(double paise){return QString::number(paise/100,'f',2);}
    int reportDays=7,reportTab=0;
    bool reportHeader(){
        auto *period=new QComboBox;
        for(int n:{7,14,30})period->addItem("Last "+number(n)+" days",n);
        period->setCurrentIndex(period->findData(reportDays));actions->addWidget(period);
        connect(period,&QComboBox::activated,this,[=]{reportDays=period->currentData().toInt();showPage("receipts");});
        auto *tabs=width()<560?static_cast<QBoxLayout*>(body):row(body);
        QStringList names{"Transactions","Performance","Z-report"};
        for(int i=0;i<names.size();++i)
            button(tabs,names[i],[=]{reportTab=i;showPage("receipts");},reportTab==i?"primary":"");
        button(body,"HSN summary CSV",[this]{
            auto from=QDate::currentDate().addDays(1-reportDays).startOfDay().toUTC();
            api("/native/hsn",{{"since",from.toString(Qt::ISODate)}},[this](QJsonValue result){
                QList<QStringList> rows{{"HSN / SAC","Tax rate (%)","Taxable (INR)","Tax (INR)","Total (INR)"}};
                for(QJsonValue line:result.toArray())
                    rows.append(QStringList{line["code"].toString(),rupees(line["rate"].toDouble()),
                        rupees(line["taxable"].toDouble()),rupees(line["tax"].toDouble()),rupees(line["total"].toDouble())});
                csvFile("hsn-summary",rows);
            });
        });
        if(reportTab==0)return false;
        QMap<QString,double> staff,payments;
        QMap<QString,QString> namesById;
        QMap<QString,QMap<int,double>> hours;
        QMap<QString,int> receipts;
        QMap<int,double> byHour;
        double overall=0;
        int count=0;
        for(QJsonValue sale:data["sales"].toArray()){
            auto date=QDateTime::fromString(sale["created_at"].toString(),Qt::ISODate).toLocalTime().date();
            if(sale["status"]=="Refunded"||date<QDate::currentDate().addDays(1-reportDays))continue;
            auto name=sale["cashier"].toString("Unassigned");
            auto id=sale["cashier_id"].toString(name);
            const int hour=QDateTime::fromString(sale["created_at"].toString(),Qt::ISODate).toLocalTime().time().hour();
            namesById[id]=name;
            staff[id]+=netTotal(sale);receipts[id]++;
            hours[id][hour]+=netTotal(sale);byHour[hour]+=netTotal(sale);overall+=netTotal(sale);
            if(date!=QDate::currentDate())continue;
            count++;
            for(QJsonValue part:sale["payments"].toArray())payments[part["method"].toString()]+=part["amount"].toDouble();
            for(QJsonValue credit:sale["credits"].toArray())for(QJsonValue part:credit["payments"].toArray())
                payments[part["method"].toString()]-=part["amount"].toDouble();
        }
        if(reportTab==1){
            auto *box=card(body,"Cashier performance");
            if(staff.isEmpty())label(box,"No transactions in this period.");
            auto names=staff.keys();
            std::sort(names.begin(),names.end(),[&](auto a,auto b){return staff[a]>staff[b];});
            auto hourly=[=](const QMap<int,double> &values){
                for(auto h:values.keys())label(box,QString("%1:00   ·   ").arg(h,2,10,QChar('0'))+money(values[h]),"muted");
            };
            label(box,"Overall · "+money(overall),"brand");
            label(box,"Hourly totals in device time","muted");hourly(byHour);
            for(auto id:names){
                label(box,namesById[id]+" · "+number(receipts[id])+" receipts · "+money(staff[id]),"brand");
                hourly(hours[id]);
            }
        }else{
            auto *box=card(body,"End-of-day reconciliation");
            auto day=QDate::currentDate().toString(Qt::ISODate);
            label(box,day,"muted");
            for(QString method:{"Cash","Card","UPI","Wallet","Store credit"})label(box,method+" · "+money(payments[method]));
            auto expected=payments["Cash"];
            auto *input=field(box,"Counted cash (₹)");
            auto *variance=label(box,"");
            auto counted=[=]{
                bool ok;double n=input->text().toDouble(&ok);
                if(!ok||!std::isfinite(n)||n<0||n!=std::round(n*100)/100)return -1.;
                return std::round(n*100);
            };
            connect(input,&QLineEdit::textChanged,this,[=]{
                auto value=counted();
                variance->setText(value<0?"Enter a valid amount.":"Register variance · "+money(value-expected));
            });
            button(box,"Export CSV",[=]{
                double value=counted();
                if(value<0){notice("Enter counted cash.");return;}
                csvFile("z-report",{{"Business date","Transactions","Expected cash","Counted cash","Variance"},
                                    {day,number(count),rupees(expected),rupees(value),rupees(value-expected)}});
            });
        }
        return true;
    }
    void exportSales(QListWidget *list){
        QList<QStringList> rows{{"Transaction","Date","Channel","Customer","Status","Original (INR)","Returned (INR)","Net (INR)"}};
        for(int i=0;i<list->count();i++){
            if(list->item(i)->isHidden())continue;
            auto sale=list->item(i)->data(Qt::UserRole).value<Obj>();
            if(sale.isEmpty())continue;
            double due=netTotal(sale),amount=sale["total"].toDouble();
            rows.append({text(sale,"reference"),text(sale,"created_at"),text(sale,"channel"),
                         text(sale,"customer"),text(sale,"status"),rupees(amount),rupees(amount-due),rupees(due)});
        }
        csvFile("sales-report",rows);
    }
