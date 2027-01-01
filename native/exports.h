    void saveExport(QString name,QString suffix,QByteArray bytes){
#ifdef BM_INTEGRATION_TEST
        QDir target(QDir::current().filePath(reportTestFolder));
#elif defined(Q_OS_IOS) || defined(Q_OS_ANDROID)
        QDir target(QStandardPaths::writableLocation(QStandardPaths::AppDataLocation)+"/Documents");
#else
        QDir target(QStandardPaths::writableLocation(QStandardPaths::DownloadLocation));
#endif
        name=name.left(64).replace(QRegularExpression("[^a-zA-Z0-9_-]"),"-");
        auto path=target.filePath("Lenlu-"+name+"-"+uuid().left(8)+"."+suffix);
#if defined(Q_OS_ANDROID) && !defined(BM_INTEGRATION_TEST) && !defined(BM_LOCAL_STAGE)
        if(bytes.isEmpty()){notice("No export data available.");return;}
        path=QFileDialog::getSaveFileName(this,"Save workspace export",QFileInfo(path).fileName(),"*."+suffix);
        if(path.isEmpty())return;
        if(path.startsWith("content:")){
            QFile destination(path);
            if(!destination.open(QIODevice::WriteOnly|QIODevice::Truncate)||destination.write(bytes)!=bytes.size()||
               !destination.flush()){notice("Could not finish writing the selected document. Check free space.");return;}
            destination.close();
            if(destination.error()!=QFileDevice::NoError){notice("Could not close the selected document.");return;}
            notice("Export saved to the selected location.");return;
        }
#endif
#if !defined(BM_INTEGRATION_TEST) && !defined(Q_OS_ANDROID) && !defined(Q_OS_IOS) && !defined(BM_LOCAL_STAGE)
        path=QFileDialog::getSaveFileName(paymentWindow?static_cast<QWidget*>(paymentWindow.data()):this,"Save workspace export",path,"*."+suffix);
        if(path.isEmpty())return;
        if(!path.endsWith("."+suffix,Qt::CaseInsensitive)){
            notice("Choose a filename ending in ."+suffix);return;
        }
#endif
        QSaveFile out(path);
        if(bytes.isEmpty()||!target.mkpath(".")||!out.open(QIODevice::WriteOnly)||
           !out.setPermissions(QFileDevice::ReadOwner|QFileDevice::WriteOwner)||out.write(bytes)!=bytes.size()||!out.commit()){
            notice("Export failed. Check available storage.");return;
        }
#ifdef Q_OS_IOS
        if(iosExportCopy(path.toUtf8().constData())){
            notice("Saved a private device copy. Choose a destination for the exported copy.");return;
        }
#endif
        notice("Saved "+QDir::toNativeSeparators(path));
    }
    void exportReceipt(Obj sale,QString paper,bool printer,QString queue={}){
        if(printer&&paper=="A4"){notice("Choose 58mm or 80mm for ESC/POS.");return;}
        api("/tokens/receipt/"+QUrl::toPercentEncoding(text(sale,"id")),{},[=](QJsonValue v){
            auto token=v["token"].toString();
            if(token.isEmpty()){notice("Receipt unavailable.");return;}
            auto url=origin+"/api/public/receipt/"+QUrl::toPercentEncoding(token)+
                (printer?"?format=escpos&width=":"/pdf?width=")+paper;
            if(str("storage")!="site")url=origin+"/api/native/document/receipt/"+QUrl::toPercentEncoding(token)+
                (printer?"?format=escpos&width=":"?width=")+paper;
            downloadDocument(url,text(sale,"reference")+"-"+paper,printer,queue);
        });
    }
    void downloadDocument(QString url,QString name,bool printer=false,QString queue={}){
        QNetworkRequest request{QUrl(url)};
        if(url.startsWith(origin+"/api/native/document/")){
            request.setRawHeader("X-BM-Client","native");
            if(str("storage")=="cloud")request.setRawHeader("X-BM-Edition","cloud");
        }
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
    static QString csvCell(QString cell){
        // Some importers ignore leading whitespace, byte-order marks and
        // invisible formatting. Keep genuine negative amounts numeric.
        static const QRegularExpression formula(
            R"(^[\s\p{Z}\p{Cf}\p{Cc}]*[=+@＝＋＠－-])");
        static const QRegularExpression amount(R"(^-[0-9]+(?:[.][0-9]+)?\z)");
        if(formula.match(cell).hasMatch()&&!amount.match(cell).hasMatch())cell.prepend("'");
        return "\""+cell.replace("\"","\"\"")+"\"";
    }
    void csvFile(QString name,QList<QStringList> rows){
        QByteArray bytes;
        for(auto row:rows){
            for(QString &cell:row)cell=csvCell(cell);
            bytes+=row.join(",").toUtf8()+"\r\n";
        }
        saveExport(name,"csv",bytes);
    }
#include "sheetExport.h"
    void exportProducts(bool sheet=false){
        if(!owner()||!screens().contains("inventory"))return;
        QList<QStringList> rows{{"Product","SKU","Barcode","Category","Unit","Price INR","Stock","Reorder point"}};
        for(QJsonValue product:data["products"].toArray()){
            auto p=product.toObject();
            rows.append(QStringList{text(p,"name"),text(p,"sku"),text(p,"barcode"),text(p,"category"),
                text(p,"unit"),rupees(p["price"].toDouble()),number(p["stock"].toDouble()),number(p["reorder"].toDouble())});
        }
        if(sheet)confirmSheet("Inventory",rows);else csvFile("inventory",rows);
    }
    void exportBillList(Arr bills,bool sheet=false){
        if(!owner()||!screens().contains("bills"))return;
        QList<QStringList> rows{{"Invoice","Customer","Issued","Due","Total INR","Paid"}};
        for(QJsonValue bill:bills){
            auto doc=bill["document"].toObject();
            rows.append(QStringList{bill["reference"].toString(),text(doc,"customer"),text(doc,"date"),
                text(doc,"due"),rupees(bill["total"].toDouble()),bill["paid_at"].isString()?"Yes":"No"});
        }
        if(sheet)confirmSheet("Bills",rows);else csvFile("bills",rows);
    }
    void storageOptions(QBoxLayout *parent){
        if(!owner())return;
        auto *options=card(parent,"Local storage");
        label(options,str("storage")=="local"?"Business records stay on this device.":"Exports use records available on this device.","muted");
        label(options,"CSV and PDF files are readable outside the app. Keep them private.","muted");
        if(screens().contains("inventory"))button(options,"Export inventory CSV",[this]{exportProducts();});
        if(screens().contains("bills"))button(options,"Export bills CSV",[this]{
            if(disconnected&&str("storage")!="local"){exportBillList(cachedBills);return;}
            api("/studio/bills",{},[this](QJsonValue rows){exportBillList(rows.toArray());});
        });
#ifdef BM_DEVICE_ONLY
        button(options,"Restore encrypted device data",[this]{restoreScreen();});
        button(options,"Export encrypted device data",[this]{
            QFile file(outbox().filePath(deviceFile()));
            if(!owner()||deviceState.isEmpty()||readRequest(deviceFile())["input"]!=deviceState||
               !file.open(QIODevice::ReadOnly)){notice("Save your changes and refresh before exporting.");return;}
            saveExport("device-data","bm",file.readAll());
        });
#endif
    }
    static double netTotal(QJsonValue sale){
        return sale["status"]=="Refunded"?0:sale["total"].toDouble()-sale["refundTotal"].toDouble();
    }
    static QString rupees(double paise){return QString::number(paise/100,'f',2);}
    QString reportStaff,reportChannel,reportMethod,reportDept;
    int reportDays=7,reportTab=0;
#include "performance.h"
    void reportFilters(const QMap<QString,Obj> &staff){
        auto today=reportEnd();
        auto localStart=today.addDays(-61);
        auto earliest=owner()&&data["reportDay"].isString()?QDate(1752,9,14):localStart;
        if(reportDays>0){reportFrom=today.addDays(1-reportDays);reportTo=today;}
        else if(reportDays==-1){reportFrom=reportTo=today.addDays(-1);}
        else {
            reportFrom=qBound(earliest,reportFrom,today);
            reportTo=qBound(reportFrom,reportTo,today);
        }
        auto *box=card(body,"Report filters");
        auto *period=new QComboBox;period->setAccessibleName("Sales period");
        const bool stale=today!=stockDate();
        period->addItem(stale?today.toString("dd MMM yyyy"):"Today",1);
        period->addItem(stale?today.addDays(-1).toString("dd MMM yyyy"):"Yesterday",-1);
        for(int n:{7,14,30})period->addItem("Last "+number(n)+" days",n);
        period->addItem("Custom dates",0);period->setCurrentIndex(period->findData(reportDays));
        box->addWidget(period);
        connect(period,&QComboBox::activated,this,[=]{forgetHistory();reportDays=period->currentData().toInt();showPage("receipts");});
        if(reportDays==0){
            auto *dates=width()<620?static_cast<QBoxLayout*>(box):row(box);
            auto picker=[=](QDate d,QString name){
                auto *edit=new QDateEdit(d);edit->setCalendarPopup(true);edit->setAccessibleName(name);
                edit->setDateRange(earliest,today);edit->setDisplayFormat("dd MMM yyyy");dates->addWidget(edit);return edit;
            };
            auto *from=picker(reportFrom,"From"),*to=picker(reportTo,"Through");
            button(dates,"Apply dates",[=]{
                if(from->date()>to->date()){notice("Choose an end date on or after the start date.");return;}
                if(from->date()<localStart){loadHistory(from->date(),to->date());return;}
                forgetHistory();reportFrom=from->date();reportTo=to->date();showPage("receipts");
            });
        }
        QMap<QString,QString> people,departments,channels,methods;
        for(auto id:staff.keys())people[id]=text(staff.value(id),"name")+" · "+id;
        for(QJsonValue sale:reportSales()){
            auto id=sellerId(sale),dept=saleDepartment(sale,staff),channel=sale["channel"].toString();
            if(!people.contains(id))people[id]=sale["cashier"].toString("Historical")+" · "+id;
            departments[dept]=dept;channels[channel]=channel;
            for(QJsonValue p:sale["payments"].toArray()){
                auto method=p["method"].toString();methods[method]=method;
            }
        }
        auto *line=width()<780?static_cast<QBoxLayout*>(box):row(box);
        auto filter=[=](QString name,const QMap<QString,QString> &options,QString *value){
            auto *pick=new QComboBox;pick->setAccessibleName(name);pick->addItem(name,"");
            pick->setMinimumContentsLength(7);pick->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
            for(auto key:options.keys())if(!key.isEmpty())pick->addItem(options.value(key),key);
            if(!value->isEmpty()&&pick->findData(*value)<0)pick->addItem(*value,*value);
            pick->setCurrentIndex(qMax(0,pick->findData(*value)));line->addWidget(pick);
            connect(pick,&QComboBox::activated,this,[=]{*value=pick->currentData().toString();showPage("receipts");});
        };
        filter("All staff",people,&reportStaff);filter("All departments",departments,&reportDept);
        filter("All payments",methods,&reportMethod);filter("All channels",channels,&reportChannel);
        label(box,reportFrom.toString("dd MMM yyyy")+" – "+reportTo.toString("dd MMM yyyy")+" IST","muted");
        if(reportDays==0&&earliest<localStart)
            label(box,"Offline history starts "+localStart.toString("dd MMM yyyy")+". Earlier dates require a connection. Select up to 31 days.","muted");
        if(!reportMethod.isEmpty())label(box,"Includes the entire bill when a split payment uses "+reportMethod+".","muted");
        if(!reportStaff.isEmpty()||!reportChannel.isEmpty()||!reportDept.isEmpty()||!reportMethod.isEmpty())
            button(box,"Clear filters",[this]{reportStaff.clear();reportChannel.clear();reportDept.clear();reportMethod.clear();showPage("receipts");});
    }
    bool reportHeader(){
        auto *tabs=width()<560?static_cast<QBoxLayout*>(body):row(body);
        QStringList names{"Transactions","Performance","Z-report"};
        for(int i=0;i<names.size();++i)
            button(tabs,names[i],[=]{reportTab=i;showPage("receipts");},reportTab==i?"primary":"");
        auto staff=teamIndex();
        if(reportTab!=2)reportFilters(staff);
        if(reportTab!=2&&needsHistory()){
            if(!hasHistory()){label(body,"Apply dates to load earlier sales.");return true;}
            label(body,"History loaded "+historyLoaded.toOffsetFromUtc(19800).toString("dd MMM yyyy HH:mm")+" IST","muted");
        }else if(!text(data,"syncedAt").isEmpty())
            label(body,(disconnected?QString("Offline · Last sync "):QString("Last sync "))+businessTime(text(data,"syncedAt")).toString("dd MMM yyyy HH:mm")+" IST","muted");
        if(!pendingSales().isEmpty())label(body,number(pendingSales().size())+" local sales pending · Excluded from confirmed totals.","muted");
        if(reportTab!=2&&reportDays>0&&reportStaff.isEmpty()&&reportDept.isEmpty()&&reportChannel.isEmpty()&&reportMethod.isEmpty()&&!disconnected)
        button(body,"HSN summary CSV",[this]{
            auto from=QDateTime(reportFrom,QTime(0,0),QTimeZone::fromSecondsAheadOfUtc(19800)).toUTC();
            api("/native/hsn",{{"since",from.toString(Qt::ISODate)}},[this](QJsonValue result){
                QList<QStringList> rows{{"HSN / SAC","Tax rate (%)","Taxable (INR)","Tax (INR)","Total (INR)"}};
                for(QJsonValue line:result.toArray())
                    rows.append(QStringList{line["code"].toString(),rupees(line["rate"].toDouble()),
                        rupees(line["taxable"].toDouble()),rupees(line["tax"].toDouble()),rupees(line["total"].toDouble())});
                csvFile("hsn-summary",rows);
            });
        });
        if(reportTab==0)return false;
        if(reportTab==1){performance(staff);return true;}
        // Reconcile payments and returns on the day they actually happened.
        QMap<QString,qint64> payments;
        int count=0;
        for(QJsonValue part:data["lateCreditPayments"].toArray())
            payments[part["method"].toString()]-=part["amount"].toInteger();
        for(QJsonValue sale:uniqueBills(data["sales"].toArray())){
            if(businessTime(sale["created_at"].toString()).date()==reportEnd()&&
               !(sale["status"]=="Refunded"&&sale["credits"].toArray().isEmpty())){
                ++count;
                for(QJsonValue part:sale["payments"].toArray())payments[part["method"].toString()]+=part["amount"].toInteger();
            }
            for(QJsonValue credit:sale["credits"].toArray()){
                if(businessTime(credit["created_at"].toString()).date()!=reportEnd())continue;
                for(QJsonValue part:credit["payments"].toArray())payments[part["method"].toString()]-=part["amount"].toInteger();
            }
        }
        {
            auto *box=card(body,"End-of-day reconciliation");
            auto day=reportEnd().toString(Qt::ISODate);
            label(box,day+" IST · All staff","muted");
            if(!data["lateCreditPayments"].isArray())
                label(box,"Credits on sales before the offline history window may be missing.","muted");
            if(!payments.contains("Cash"))payments["Cash"]=0;
            for(auto method:payments.keys())label(box,method+" · "+money(payments[method]));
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
        QList<QStringList> rows{{"Transaction","Date (IST)","Staff ID","Staff","Department","Channel","Customer","Status","Original (INR)","Returned (INR)","Net (INR)"}};
        auto staff=teamIndex();
        for(int i=0;i<list->count();i++){
            if(list->item(i)->isHidden())continue;
            auto sale=list->item(i)->data(Qt::UserRole).value<Obj>();
            if(sale.isEmpty())continue;
            double due=netTotal(sale),amount=sale["total"].toDouble();
            rows.append({text(sale,"reference"),businessTime(text(sale,"created_at")).toString("yyyy-MM-dd HH:mm:ss"),sellerId(sale),
                         text(sale,"cashier"),saleDepartment(sale,staff),text(sale,"channel"),
                         text(sale,"customer"),text(sale,"status"),rupees(amount),rupees(amount-due),rupees(due)});
        }
        csvFile("sales-report",rows);
    }
