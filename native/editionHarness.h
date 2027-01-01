        const int phase=qEnvironmentVariableIntValue("BM_TEST_EDITION");
        const bool local=QStringLiteral(BM_EDITION)=="local";
        refresh.setInterval(60000);
        QPointer<QLineEdit> unsaved;
        int pulse=0;
        QPointer<QLineEdit> draft;
        QPointer<QWidget> dashboard;
#include "deviceChecks.h"
        connect(timer,&QTimer::timeout,this,[=]()mutable{
            if(waiting)return;
            auto check=[=](bool ok){
                if(!ok){grab().save("failure.png");qWarning()<<"Edition failure"<<phase<<stage<<page<<message->text();QCoreApplication::exit(1);}
                return ok;
            };
            auto paperHas=[=](QString name,QString marker){
                auto *paper=paperPane?paperPane->findChild<QTextBrowser*>(name):nullptr;
                return paper&&paper->isVisible()&&paper->toPlainText().contains(marker);
            };
            switch(stage++){
            case 0:
#ifndef Q_OS_WIN
                if(phase==2&&!check(testKeyring(false)))return;
#endif
                if(phase==2){resumeLogin();stage=8;break;}
                if(phase==3&&!check(loadSession().isEmpty()))return;
                grab().save("login.png");
                entry("Email","owner@example.invalid");
                entry("Password",qEnvironmentVariable("BM_TEST_PASSWORD"));
                for(auto *c:scroll->widget()->findChildren<QCheckBox*>())c->setChecked(true);
                if(phase==1)stage=100;
                check(click("Accept and continue")||click("Sign in"));break;
            case 100:
                if(!check(profile.isEmpty()&&message->text().contains(local?"temporarily unavailable":"Cloud storage is unavailable")&&
                          message->text().contains("credentials were not sent")))return;
                qInfo()<<"Verified readiness failure, no credential submission and manual retry";
                stage=1;check(click("Accept and continue")||click("Sign in"));break;
            case 1:
                if(!check(!profile.isEmpty()&&str("storage")==BM_EDITION))return;
                if(phase==4){
                    // A real timer expiry must still clear access and the saved
                    // login. Move the simulated server's clock near the limit.
                    if(!check(!loadSession().isEmpty()&&setDeadline(accessEnd,accessEnd.addMSecs(-100))))return;
                    stage=104;break;
                }
                if(phase==3){
                    if(local&&!check(!deadline.isActive()))return;
                    if(local&&!readyPackages.isEmpty()){
                        showPage("plan");
                        if(!check(click("Install "+readyPackages.at(0)["id"].toString())))return;
                        stage=1;break;
                    }
                    stage=8;break;
                }
                if(!check(page=="setup"&&deadline.isActive()&&deadline.interval()==3600000))return;
                // The local name belongs to this device. The Cloud fixture has
                // no saved setup yet, so the optional setup field is absent.
                if(local&&!check(entry("Business name","Example shop")&&click("Save and continue")))return;
                for(auto *field:scroll->widget()->findChildren<QLineEdit*>())
                    if(field->accessibleName()==(local?"Business address":"Business name"))draft=field;
                if(!check(draft!=nullptr))return;
                draft->setText("Unsaved draft");
                stage=111;sync(true);
                break;
            case 111:
                if(!check(draft&&draft->isVisible()&&draft->text()=="Unsaved draft"&&page=="setup"&&
                          (!local||str("name")=="Example shop")))return;
                qApp->applicationStateChanged(Qt::ApplicationActive);
                if(!check(!waiting&&scroll->isEnabled()&&message->isHidden()))return;
                qInfo()<<"Verified stable setup during automatic refresh and reactivation";
                stage=112;check(click("Set up later"));
                break;
            case 112:
                if(!check(page=="home"))return;
                dashboard=scroll->widget();
                sync(true);
                break;
            case 113:
            case 114:
            case 115:
                if(!check(dashboard&&dashboard==scroll->widget()&&page=="home"&&message->isHidden()))return;
                qApp->applicationStateChanged(Qt::ApplicationActive);
                if(!check(!waiting&&scroll->isEnabled()))return;
                if(stage<=115)sync(true);
                else {qInfo()<<"Verified stable dashboard across repeated checks";stage=2;}
                break;
            case 2:
                if(!check(screens().contains("bills")&&screens().contains("inventory")&&screens().contains("sale")))return;
                resize(1280,850);showPage("home");
                if(!check(click("Toggle sidebar")&&!sidebar->isVisible()&&menu->isVisible()&&click("Toggle sidebar")&&sidebar->isVisible()))return;
                if(!check(scroll->widget()->findChildren<QLabel*>("dailyTrend").size()==4))return;
                stage=105;break;
            case 105:
                grab().save("overview.png");
                showPage("inventory");
                if(!check(click("Add product")&&entry("Product name","Unsaved draft")))return;
                for(auto *field:scroll->widget()->findChildren<QLineEdit*>())
                    if(field->accessibleName()=="Product name")unsaved=field;
                if(!check(paperHas("productDraft","Unsaved draft")&&unsaved && accessEnd.isValid() && deadline.isActive() && deadline.interval()==3600000))return;
                stage=101;break;
            case 101:{
                // Replay early wakeups and activation bursts with an editor open.
                // Include an absent server clock and a long-dated license.
                if(!pulse&&!check(setDeadline(accessEnd)&&deadline.interval()==3600000))return;
                for(int n=0;n<8;++n){
                    if(!check(QMetaObject::invokeMethod(&deadline,"timeout",Qt::DirectConnection)))return;
                    checkWorkspace(true);
                    if(!check(!waiting&&scroll->isEnabled()&&unsaved&&unsaved->text()=="Unsaved draft"))return;
                }
                if(++pulse<8){stage=101;break;}
                if(!check(QMetaObject::invokeMethod(&refresh,"timeout",Qt::DirectConnection)&&waiting&&
                          scroll->isEnabled()&&!message->text().contains("Connecting")))return;
                break;
            }
            case 102:
                if(!check(unsaved&&unsaved->text()=="Unsaved draft"&&scroll->isEnabled()&&
                          !message->text().contains("Connecting")&&deadline.isActive()))return;
                qInfo()<<"Verified 64 early wakeups, 64 foreground events and a silent workspace refresh";
                sessionEnd=QDateTime::currentDateTimeUtc().addSecs(30);
                checkWorkspace(false);
                if(!check(waiting&&scroll->isEnabled()&&!message->text().contains("Connecting")))return;
                break;
            case 103:
                if(!check(unsaved&&unsaved->text()=="Unsaved draft"&&scroll->isEnabled()&&
                          sessionEnd>QDateTime::currentDateTimeUtc().addSecs(90)))return;
                qInfo()<<"Verified background sign-in renewal with a draft open";
                stage=3;break;
            case 104:
                if(!check(profile.isEmpty()&&loadSession().isEmpty()&&!deadline.isActive()&&
                          !refresh.isActive()&&message->text().contains("Access ended")))return;
                qInfo()<<"Verified access expiry without a new connection";
                QCoreApplication::exit(0);break;
            case 3:
                check(entry("Product name","Private sample")&&entry("SKU","TEST01")&&entry("Barcode","7891234567890")&&
                      entry("Selling price (₹)","10")&&entry("Opening stock","5")&&click("Add product"));break;
            case 4:{
                if(!check(data["products"].toArray().size()==1))return;
                showPage("inventory");
                // Give the new table a full layout pass before the screenshot.
                stage=12;break;
            }
            case 12:{
                stage=5;
                if(!check(paperHas("stockPaper","TEST01")))return;
                grab().save("inventory.png");
                auto products=data["products"].toArray();
                QCheckBox *select=nullptr;
                for(auto *candidate:scroll->widget()->findChildren<QCheckBox*>())
                    if(candidate->accessibleName()=="Select Private sample")select=candidate;
                if(!check(select&&select->parentWidget()->actions().size()>=5))return;
                for(int key:{Qt::Key_Menu,Qt::Key_F10}){
                    auto *panel=select->parentWidget();
                    QKeyEvent press(QEvent::KeyPress,key,key==Qt::Key_Menu?Qt::NoModifier:Qt::ShiftModifier);
                    QApplication::sendEvent(panel,&press);
                    bool shown=false;
                    for(auto *menu:panel->findChildren<QMenu*>())if(menu->isVisible()){shown=true;menu->close();}
                    if(!check(shown))return;
                }
                select->click();
                if(!check(currentProducts(true).size()==1&&click("Download selected")&&click("Back")&&click("Clear selection")))return;
                auto cancel=std::make_shared<std::atomic_bool>(false);
                auto png=stockDownload(products,"png",cancel),svg=stockDownload(products,"svg",cancel);
                auto bundle=stockDownload(products,"all",cancel),pdf=stockDownload(products,"pdf",cancel);
                if(!check(decodeCode(QImage::fromData(png.second))=="item:7891234567890"&&svg.second.startsWith("<svg")&&
                    bundle.second.startsWith("PK")&&pdf.second.startsWith("%PDF-")))return;
                cancel->store(true);if(!check(stockDownload(products,"all",cancel).second.isEmpty()))return;
                if(!check(entry("Search inventory","not-a-product")&&currentProducts().isEmpty()&&entry("Search inventory","TEST01")&&currentProducts().size()==1))return;
                bool exported=false;
                for(auto *combo:scroll->widget()->findChildren<QComboBox*>())if(combo->accessibleName()=="Export items"){
                    combo->setCurrentIndex(2);emit combo->activated(2);exported=true;
                }
                if(!check(exported&&click("Scan to add or edit")&&entry("Product code","item:7891234567890")&&click("Continue")))return;
                if(!check(click("Cancel")))return;
                if(!check(click("Scan to add or edit")&&entry("Product code","new-code")&&click("Continue")&&click("Cancel")))return;
                inventoryTerm.clear();showPage("inventory");
                qInfo()<<"Verified native selection, search, scan, Excel, QR PNG, SVG, PDF, ZIP and cancellation";
                if(local){
                    if(!check(click("Starter catalog")&&entry("Workspace ID",str("tenant"))&&click("Load starter catalog")
                              &&data["products"].toArray().size()==50&&click("Starter catalog")&&click("Restore previous catalog")
                              &&data["products"].toArray()==products))return;
                    auto id=products.at(0)["id"];
                    Obj input{{"items",Arr{Obj{{"product_id",id},{"qty",2}}}},{"payments",Arr{Obj{{"method","Cash"},{"amount",2000}}}}};
                    auto op=uuid();submitSale(input,op,{});submitSale(input,op,{});
                    if(!check(data["sales"].toArray().size()==1 && data["products"].toArray().at(0)["stock"]==3))return;
                    auto sale=data["sales"].toArray().at(0).toObject();receipt(sale);
                    if(!check(paperHas("receiptPaper","20.00")&&click("Preview receipt")))return;
                    auto *d=findChild<QDialog*>("paperPreview");if(!check(d!=nullptr))return;
                    d->grab().save("receipt.png");d->accept();
                }
                showPage("bills");break;
            }
            case 5:check(click("New bill"));break;
            case 6:
                if(!check(entry("Description","Private sample")&&entry("Customer","Synthetic buyer")&&
                    entry("Unit price (₹)","25.50")))return;
                stage=106;break;
            case 106:stage=107;break;
            case 107:
                if(!check(paperHas("invoiceDraft","25.50")&&workArea->direction()==QBoxLayout::LeftToRight))return;
                grab().save("draft-wide.png");resize(390,790);break;
            case 108:
                if(!check(paperHas("invoiceDraft","Synthetic buyer")&&workArea->direction()==QBoxLayout::TopToBottom))return;
                // A desktop layout can clamp the first resize to its previous
                // minimum width. Exercise the phone width after reflow as well.
                resize(390,790);stage=109;break;
            case 109:
                if(!check(width()==390&&paperHas("invoiceDraft","25.50")&&
                          paperPane->geometry().top()>=scroll->geometry().bottom()))return;
                grab().save("draft-compact.png");resize(1280,850);
                stage=7;check(click("Save bill"));break;
            case 7:{
                if(!check(cachedBills.size()==1&&cachedBills.at(0)["total"]==2550&&cachedBills.at(0)["reference"]=="INV-0000001"))return;
                auto saved=QJsonDocument::fromJson(loadSession()).object();
                if(!check(saved["resume"].toString().size()==64&&saved["edition"]==BM_EDITION))return;
                saved["until"]=QDateTime::currentDateTimeUtc().addSecs(-1).toString(Qt::ISODate);
                if(!check(saveSession(QJsonDocument(saved).toJson())))return;
#ifndef Q_OS_WIN
                if(!check(testKeyring(true)))return;
#endif
                QCoreApplication::exit(0);break;
            }
            case 8:
                if(!check(!profile.isEmpty()&&data["products"].toArray().size()==1))return;
                showPage("bills");break;
            case 9:{
                if(!check(cachedBills.size()==1&&cachedBills.at(0)["total"]==2550&&cachedBills.at(0)["reference"]=="INV-0000001"))return;
                auto *open=static_cast<QPushButton*>(nullptr);
                for(auto *b:scroll->widget()->findChildren<QPushButton*>())if(b->text()=="View bill")open=b;
                if(!check(open&&open->contextMenuPolicy()==Qt::ActionsContextMenu&&open->actions().size()>=2))return;
                if(!check(paperHas("billListPaper","25.50")))return;
                open->actions().first()->trigger();
                auto *d=findChild<QDialog*>("paperPreview");
                if(!check(d&&d->findChild<QTextBrowser*>()->toPlainText().contains("25.50")))return;
                d->grab().save("invoice.png");
                for(QString paper:{"58mm","80mm","A4"}){
                    d->findChild<QComboBox*>()->setCurrentText(paper);
                    for(auto *b:d->findChildren<QPushButton*>())if(b->text()=="Save preview PDF")b->click();
                }
                d->accept();open->click();
                if(!check(paperHas("savedInvoice","25.50")))return;
                qInfo()<<"Verified automatic wide and compact previews, saved bill and product details";
                showPage("settings");
                if(!check(!paperPane))return;
                check(click("Export inventory CSV")&&click("Export bills CSV"));break;
            }
            case 10:
                if(local&&!check(click("Export encrypted device data")))return;
                if(!check(exportDestination("https://script.google.com/macros/s/"+QString(24,'x')+"/exec")
                   &&!exportDestination("https://script.google.com.example.invalid/macros/s/"+QString(24,'x')+"/exec")
                   &&!exportRedirect(QUrl("https://example.invalid/macros/echo"))
                   &&exportRedirect(QUrl("https://script.googleusercontent.com/macros/echo?value=test"))))return;
                showPage("google");
                if(!check(click("Export inventory to Sheets")&&entry("Export script URL","https://script.google.com/macros/s/"+QString(24,'x')+"/exec")
                    &&entry("Private export key",QString(64,'a'))&&click("Send to Google Sheets")
                    &&message->text().contains("approval")))return;
                for(auto *c:scroll->widget()->findChildren<QCheckBox*>())c->setChecked(true);
                if(!check(click("Send to Google Sheets")&&message->text().contains("Simulated")))return;
                if(phase==3){
#ifdef BM_DEVICE_ONLY
                    if(!check(deviceChecks()))return;
#endif
                    showPage("inventory");
                    if(!check(click("Import items")))return;
                    auto *editor=scroll->widget()->findChild<QPlainTextEdit*>();
                    if(!check(editor&&click("Basic JSON")&&click("Detailed JSON")&&editor->toPlainText().isEmpty()))return;
                    for(const auto &kind:{QString("basic"),QString("detailed")}){
                        QFile sample(":/samples/products-"+kind+".json");
                        if(!check(sample.open(QIODevice::ReadOnly)))return;
                        QString error;
                        auto rows=StockFiles::parse(sample.readAll(),"json",error);
                        if(!check(error.isEmpty()&&rows.size()==(kind=="basic"?3:5)))return;
                    }
                    qInfo()<<"Verified both sample JSON files without changing inventory";
                    QFile sample(":/samples/products-basic.json");
                    if(!check(sample.open(QIODevice::ReadOnly)))return;
                    editor->setPlainText(QString::fromUtf8(sample.readAll()));
                    stage=13;check(click("Import products"));break;
                }
                showPage("home");check(click("Sign out"));break;
            case 13:{
                if(!check(data["products"].toArray().size()==4&&exactProduct("0000910002").value("price")==1250))return;
                showPage("inventory");
                if(!check(entry("Search inventory","DEMO-PN-02")&&paperHas("stockPaper","Black gel pen")))return;
                if(!check(click("Import items")))return;
                QFile sample(":/samples/products-detailed.json");
                auto *editor=scroll->widget()->findChild<QPlainTextEdit*>();
                if(!check(editor&&sample.open(QIODevice::ReadOnly)))return;
                editor->setPlainText(QString::fromUtf8(sample.readAll()));
                check(click("Import products"));break;
            }
            case 14:{
                auto rice=exactProduct("DEMO-910012");
                if(!check(data["products"].toArray().size()==9&&rice.value("stock")==32.75&&
                          rice.value("price")==6250&&rice.value("unit")=="kg"))return;
                qInfo()<<"Verified import in"<<BM_EDITION<<"including fractional stock and leading zeros";
                showPage("studio");
                if(!check(paperHas("studioPaper","SAMPLE RECEIPT")))return;
                grab().save("receipt-studio.png");
                showPage("sale");
                if(!check(entry("Find product","0000910002")&&click("Add to cart")))return;
                break;
            }
            case 15:{
                auto *paper=scroll->widget()->findChild<QTextBrowser*>("salePaper");
                if(!check(paper&&paper->isVisible()&&paper->toPlainText().contains("12.50")&&
                          paper->toPlainText().contains("Black gel pen")))return;
                grab().save("checkout.png");
                qInfo()<<"Verified live checkout and receipt studio previews";
                stage=11;showPage("home");check(click("Sign out"));break;
            }
            case 11:
                if(check(profile.isEmpty()&&loadSession().isEmpty()))QCoreApplication::exit(0);
                break;
            default:check(false);
            }
        });
        timer->start(260);
        QTimer::singleShot(90000,this,[]{QCoreApplication::exit(2);});
