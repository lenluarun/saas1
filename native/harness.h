    // Only compiled for a dedicated test build. No credentials in release code.
    QString reportTestFolder;
    // Render the same saved snapshot through the actual reports and export
    // buttons, first online and then disconnected. No changes go to the server.
    template<class Click,class Entry>
    bool inspectReports(Click click,Entry entry){
        QFile file("report-fixture.json");
        if(!file.open(QIODevice::ReadOnly))return false;
        auto fixture=QJsonDocument::fromJson(file.readAll()).object();
        if(fixture.isEmpty())return false;
        auto original=data;
        for(auto key:fixture.keys())data[key]=fixture.value(key);
        auto count=[this]{
            auto staff=teamIndex();
            int total=0;
            for(QJsonValue sale:reportSales())if(inReport(sale,staff))++total;
            return total;
        };
        auto exportReport=[&](QString title){
            if(click(title))return true;
            qWarning()<<"Report button unavailable"<<reportTestFolder<<reportTab<<title;
            return false;
        };
        for(int days:{1,-1,7,14,30}){
            reportDays=days;
            showPage("receipts");
            if(count()!=(days==1?3:days==-1?1:4))return false;
        }
        reportDays=0;reportFrom=QDate(2026,5,31);reportTo=QDate(2026,6,1);
        reportStaff="removed";if(count()!=2)return false;
        reportStaff.clear();reportDept="Front";if(count()!=2)return false;
        reportDept.clear();reportMethod="Card";if(count()!=2)return false;
        reportMethod.clear();reportChannel="Web";if(count()!=1)return false;
        reportChannel.clear();
        for(bool cached:{false,true}){
            disconnected=cached;
            reportTestFolder=cached?"cached":"online";
            reportTab=1;showPage("receipts");
            if(!pendingSales().isEmpty()){
                reportTestFolder="pending-"+reportTestFolder;
                bool excluded=false;
                for(auto *label:scroll->widget()->findChildren<QLabel*>())
                    excluded|=label->text().contains("1 local sales pending · Excluded from confirmed totals.");
                if(!excluded){qWarning()<<"missing pending notice";return false;}
            }
            bool sync=false,peak=false;
            for(auto *label:scroll->widget()->findChildren<QLabel*>()){
                sync|=label->text().contains(cached?"Offline · Last sync ":"Last sync ");
                peak|=label->text().contains("Peak 23:00 · Quietest active hour 00:00",Qt::CaseInsensitive);
            }
            if(!sync||!peak){
                qWarning()<<"Report labels"<<reportTestFolder<<"sync"<<sync<<"peak"<<peak;
                return false;
            }
            if(!exportReport("Overall sales CSV")||!exportReport("Staff CSV")||
               !exportReport("Hourly CSV")||!exportReport("Payments CSV"))return false;
            reportTab=0;showPage("receipts");
            if(!exportReport("Export CSV"))return false;
            reportTab=2;showPage("receipts");
            if(!entry("Counted cash (₹)","10.00")||!exportReport("Export CSV"))return false;
        }
        reportTestFolder.clear();data=original;disconnected=false;
        reportDays=7;reportTab=1;
        return true;
    }
    // Test-only keyring for the disposable loopback profile. The wrapping
    // key lives in the parent test process and is never saved next to data.
    bool testKeyring(bool write){
        QScopedValueRollback<QString> p(profile,QString("test/keyring"));
        QScopedValueRollback<Obj> a(account,Obj{{"tenant","test"},{"actor","keyring"}});
        QScopedValueRollback<QByteArray> k(journalKey,QByteArray::fromHex(qgetenv("BM_TEST_WRAPPING_KEY")));
        const auto file="vault-"+cacheId+".bm";
        if(write){
            auto login=QJsonDocument::fromJson(loadSession()).object();
            return !login.isEmpty() && login.contains("proof") &&
                saveRequest(file,{{"tenant","test"},{"actor","keyring"},{"id",cacheId},{"input",login}});
        }
        auto login=readRequest(file)["input"].toObject();
        return !login.isEmpty() && saveSession(QJsonDocument(login).toJson(QJsonDocument::Compact));
    }
    void startHarness(){
        auto *timer=new QTimer(this);
        int stage=0;
        auto click=[this](QString name){
            QWidget *scope=paymentWindow.data()?static_cast<QWidget*>(paymentWindow.data()):scroll->widget();
            for(auto *b:scope->findChildren<QPushButton*>())
                if((b->text()==name||b->accessibleName()==name) && b->isVisible() && b->objectName()!="active"){b->click();return true;}
            return false;
        };
        auto entry=[this](QString name,QString value){
            for(auto *e:scroll->widget()->findChildren<QLineEdit*>())
                if(e->accessibleName()==name){e->setText(value);return true;}
            return false;
        };
#ifdef BM_POST_LOGIN_TEST
        {
#include "postLoginHarness.h"
            return;
        }
#endif
        if(qEnvironmentVariableIsSet("BM_TEST_EDITION")){
#include "editionHarness.h"
            return;
        }
        if(qEnvironmentVariableIsSet("BM_TEST_RESET_FORM")){
            connect(timer,&QTimer::timeout,this,[=]()mutable{
                if(waiting)return;
                bool ok=false;
                switch(stage++){
                case 0: resize(375,740);ok=click("Forgot password?");break;
                case 1: grab().save("request.png");
                        ok=entry("Business email","owner@example.invalid")&&click("Send reset code");break;
                case 2: grab().save("code.png");
                        ok=entry("Eight-digit reset code","01234567")&&entry("New password · 12+ characters","Test-only-1234")
                           &&entry("Confirm new password","not-a-match")&&click("Save new password");break;
                case 3: ok=message->text().contains("do not match")&&entry("Confirm new password","Test-only-1234")
                           &&click("Save new password");break;
                case 4: ok=message->text().startsWith("Password updated.")&&entry("Email","owner@example.invalid");
                        if(ok)QCoreApplication::exit(0);break;
                }
                if(!ok){qWarning()<<"Reset form failed at step"<<stage-1;QCoreApplication::exit(1);}
            });
            timer->start(250);
            QTimer::singleShot(30000,this,[]{QCoreApplication::exit(2);});
            return;
        }
        auto preview=[=](QString button,QString name,QString expected){
            if(!click(button))return false;
            auto dialogs=findChildren<QDialog*>("paperPreview");
            for(auto *dlg:dialogs)if(dlg->isVisible()){
                auto *text=dlg->findChild<QTextBrowser*>("documentPaper");
                auto *sizes=dlg->findChild<QComboBox*>();
                bool ok=text&&sizes&&text->toPlainText().contains(expected);
                if(ok){
                    dlg->grab().save(name+".png");
                    dlg->resize(304,590);
                    for(QString paper:{"58mm","80mm","A4"}){
                        sizes->setCurrentText(paper);
                        auto small=dlg->grab();
                        if(paper=="58mm")small.save(name+"-narrow.png");
                        ok=ok&&text->toPlainText().contains(expected)&&text->horizontalScrollBar()->maximum()==0;
                    }
                }
                dlg->accept();return ok;
            }
            return false;
        };
        connect(timer,&QTimer::timeout,this,[=]()mutable{
            if(waiting)return;
            // Do not capture before in-flight product artwork and layouts settle.
            if(stage==13 && !net.findChildren<QNetworkReply*>().isEmpty())return;
            bool ok=true;
            switch(stage++){
            case 0:
                {
                    if(qEnvironmentVariableIsSet("BM_TEST_COLD_OFFLINE")){
                        ok=testKeyring(false);
                        if(ok)resumeLogin();
                        stage=563;break;
                    }
                    auto now=QDateTime::currentDateTimeUtc();
                    auto later=now.addDays(1),early=now.addSecs(60);
                    if(offlineLimit(now,later,{})!=now.addSecs(43200) ||
                       offlineLimit(now,early,{})!=early ||
                       offlineLimit(now,later,early.toString(Qt::ISODateWithMs))!=early ||
                       offlineLimit(now,later,"broken").isValid()){ok=false;break;}
                    Arr bins{Obj{{"id","lot"},{"product_id","weight"},{"quantity",1.5},
                        {"bins",Arr{Obj{{"location","Z"},{"quantity",1.0}}}}}};
                    Obj move{{"product_id","weight"},{"lot","lot"},{"location","A"},{"quantity",0.5}};
                    ok=adjustBins(bins,move)&&!adjustBins(bins,move)&&bins.at(0)["bins"][0]["location"]=="Z";
                    move["from"]="Z";move["quantity"]=0.375;
                    ok=ok&&adjustBins(bins,move)&&bins.at(0)["bins"][0]["quantity"]==0.625&&
                        bins.at(0)["bins"][1]["quantity"]==0.875;
                    if(!ok)break;
                    for(QString input:{"=1+1","\t+1","\r\n@item"," -1+1","\u200B=1","\uFEFF+1","　＝1"}){
                        if(csvCell(input)!="\"'"+input+"\""){ok=false;break;}
                    }
                    if(!ok || csvCell("-12.30")!="\"-12.30\"" || csvCell("A,\"B\"")!="\"A,\"\"B\"\"\""){
                        ok=false;break;
                    }
                    const QDate lastDay(2026,12,31);
                    if(!expiryLabel("2026-12-31",lastDay).contains("Expiring soon") ||
                       !expiryLabel("2026-12-31",lastDay.addDays(1)).contains("EXPIRED") ||
                       !expiryLabel("2027-01-07",lastDay).contains("Expiring soon") ||
                       !expiryLabel("2027-01-08",lastDay).contains("Expires") ||
                       !expiryLabel("invalid",lastDay).contains("Check expiry") ||
                       !expiryLabel({},lastDay).isEmpty()){ok=false;break;}
                    const auto original=data;
                    data={{"syncedAt","2026-12-31T18:29:59.999Z"}};
                    ok=reportEnd()==QDate(2026,12,31);
                    data["syncedAt"]="2026-12-31T18:30:00.000Z";
                    ok=ok&&reportEnd()==QDate(2027,1,1);
                    data["reportDay"]="2026-12-31";
                    ok=ok&&reportEnd()==QDate(2026,12,31);
                    data=original;
                    if(!ok)break;
                    Obj pkg{{"id","retail"},{"sha256",QString(64,'a')},{"resourceSha256",QString(64,'b')}};
                    Obj grant{{"tenant","sample"},{"actor","staff"},{"operator","A"},{"owner",false},
                              {"role","cashier"},{"schema",1},{"license","active"},{"packages",Arr{pkg}},
                              {"storage","sheets"},{"paired",true}};
                    if(!validManifest(grant)){ok=false;break;}
                    for(QString field:{"tenant","actor","operator","role","license","owner","schema","packages"}){
                        auto invalid=grant;invalid.remove(field);
                        if(validManifest(invalid)){ok=false;break;}
                    }
                    if(!ok)break;
                    grant["packages"]=Arr{pkg,pkg};
                    if(validManifest(grant)){ok=false;break;}
                    pkg["id"]="reports";grant["packages"]=Arr{pkg};
                    if(validManifest(grant)){ok=false;break;}
                    pkg["id"]="retail";pkg["resourceSha256"]="bad";grant["packages"]=Arr{pkg};
                    if(validManifest(grant)){ok=false;break;}
                    Obj stock{{"stock",10},{"availableToday",6},{"availableTomorrow",2},
                              {"stockDay",stockDate().toString(Qt::ISODate)}};
                    if(availableStock(stock)!=6){ok=false;break;}
                    stock["stockDay"]=stockDate().addDays(-1).toString(Qt::ISODate);
                    if(availableStock(stock)!=2){ok=false;break;}
                    stock["stockDay"]=stockDate().addDays(-2).toString(Qt::ISODate);
                    if(availableStock(stock)!=0){ok=false;break;}
                    ScanLatch scans;
                    if(!scans.accept("A")||scans.accept("A")||!scans.accept("B")||
                       scans.accept("")||scans.accept("B")||scans.accept("")||
                       scans.accept("")||!scans.accept("B")){ok=false;break;}
                }
                ok=decodeCode(QImage("scanner-test.png"))=="Lenlu BM camera check";
                if(!ok)break;
                grab().save("login.png");
                entry("Email","shop@example.invalid");
                entry("Password",qEnvironmentVariable("BM_TEST_PASSWORD"));
                entry("Authenticator or recovery code (if enabled)",qEnvironmentVariable("BM_TEST_FACTOR"));
                scroll->widget()->findChild<QCheckBox*>()->setChecked(true);
                ok=click("Accept and continue")||click("Sign in");
                stage=qEnvironmentVariableIsSet("BM_TEST_PACK_RESUME")?561:
                    qEnvironmentVariableIsSet("BM_TEST_RESUME")?41:100;
                break;
            case 100:
            case 101:
            case 102:
            case 103:
                ok=message->text().contains(stage==101?"credentials were not sent":
                    stage==102?"This workspace edition could not be verified":
                    stage==103?"Use standard BM sign-in":"create the first BM workspace")
                    && (click("Accept and continue")||click("Sign in"));
                if(stage==104)stage=1;
                break;
            case 1:ok=page=="setup"&&click("Skip");break;
            case 2:ok=click("Set up later");break;
            case 3:
                grab().save("overview.png");
                ok=page=="home"&&!screens().contains("events")&&click("Settings")&&click("Resume business setup")
                    &&step==1&&click("Set up later");stage=40;break;
            case 40:ok=click("Inventory")&&click("Put away");stage=4;break;
            case 4:ok=click("Load batches");break;
            case 5:ok=entry("Shelf or bin","Rack 2")&&click("Put away");break;
            case 6:ok=message->text().contains("location saved")&&click("Point of sale");break;
            case 7:{
                grab().save("pos.png");
                auto raw="item:"+data.value("products")[0]["barcode"].toString();
                ok=entry("Find product",decodeCode(codeImage(raw,420)))&&click("Add to cart");
                break;
            }
            case 8:{
                auto *live=scroll->widget()->findChild<QTextBrowser*>("salePaper");
                ok=live&&live->toPlainText().contains("10.00")&&!cart.isEmpty()&&click("Checkout");stage=108;break;
            }
            case 108:{
                if(!paymentWindow||!click("Preview bill")){ok=false;break;}
                auto *paper=paymentWindow->findChild<QTextBrowser*>("documentPaper");
                paymentWindow->grab().save("checkout-preview.png");
                ok=paper&&paper->toPlainText().contains("10.00")&&click("Continue to payment")&&click("Complete sale");
                stage=9;break;
            }
            case 9:{
                static int part=0;
                if(part==0){
                    ok=cart.isEmpty()&&message->text().contains("Sale completed")&&click("Find receipt");
                    if(ok)ok=entry("Invoice number or receipt QR",data.value("sales")[0]["reference"].toString())&&click("Find receipt");
                }else if(part==1)ok=preview("Preview receipt","receipt-preview","10.00")&&click("ESC/POS");
                else if(part==2)ok=QDir().entryList({"Lenlu-*.bin"}).size()==1&&click("Save PDF");
                else if(part==3){
                    ok=QDir().entryList({"Lenlu-*.pdf"}).size()==1&&click("Return items");
                    auto *qty=scroll->widget()->findChild<QLineEdit*>();
                    if(qty)qty->setText("1");
                    ok=ok&&qty&&click("Review refund");
                }else if(part==4)ok=click("Confirm refund");
                else ok=message->text().contains("Return recorded")&&click("Plan && add-ons");
                if(part++<5)stage--;
                break;
            }
            case 10:{
                static int part=0;
                if(part==0){
                    QFile flag("offline");
                    ok=flag.open(QFile::WriteOnly)&&click("Point of sale")&&click("Add to cart")&&click("Checkout");
                }else if(part==1){
                    ok=disconnected&&paymentWindow;
                    if(ok){
                        // Quote 1.25 kg with a 10% discount and 5% tax. No electronic
                        // payment may create a journal entry while disconnected.
                        auto before=data;
                        auto sku=data.value("products")[0].toObject();
                        sku["price"]=10000;sku["tax"]=500;sku["unit"]="kg";sku["stock"]=3.5;sku["availableToday"]=3.5;
                        sku["stockDay"]=stockDate().toString(Qt::ISODate);sku["promo"]=Obj{};
                        data["products"]=Arr{sku};
                        auto tenant=data.value("tenant").toObject();
                        tenant["brand"]=Obj{{"couponCode","SAVE"},{"couponPercent",10}};
                        data["tenant"]=tenant;
                        Arr lines{Obj{{"product_id",sku["id"]},{"qty",1.25}}};
                        auto quote=localQuote(lines,"save");
                        if(quote["subtotal"]!=12500||quote["discount"]!=1250||quote["tax"]!=563||quote["total"]!=11813){
                            qWarning()<<"weighed quote failed";ok=false;break;
                        }
                        for(QString method:{"Card","UPI"}){
                            submitSale(Obj{{"items",lines},{"coupon","SAVE"},{"payments",Arr{Obj{{"method",method},{"amount",11813}}}}},uuid(),quote);
                            if(!paymentError||!paymentError->text().contains("cash only")||!pendingSales().isEmpty()){ok=false;break;}
                        }
                        if(!ok)break;
                        data=before;
                        qInfo()<<"Offline quote and electronic tender blocks passed";
                        ok=click("Complete sale")&&cart.isEmpty()&&pendingSales().size()==1&&click("Pending receipts")&&
                            preview("Preview pending receipt","pending-receipt","PENDING CONFIRMATION");
                    }
                    QFile::remove("offline");
                    if(ok){
                        const auto file=pendingSales().first();
                        QFile bytes(outbox().filePath(file));
                        ok=bytes.open(QFile::ReadWrite);
                        auto saved=bytes.readAll();
                        if(!ok||saved.size()<=44){ok=false;break;}
                        auto changed=saved;changed[44]=char(changed.at(44)^1);
                        bytes.seek(0);bytes.write(changed);bytes.close();
                        ok=readRequest(file).isEmpty() && bytes.open(QFile::WriteOnly) && bytes.write(saved)==saved.size();
                        bytes.close();
                        if(!ok)break;
                        auto sale=readRequest(file);
                        const auto id=text(sale,"id");
                        if(text(sale.value("localReceipt").toObject(),"reference")!="LOCAL-"+id.left(8).toUpper()){ok=false;break;}
                        auto beforeKey=journalKey;
                        journalKey.clear();
                        ok=readRequest(file).isEmpty();journalKey=beforeKey;
                        auto priorProfile=profile;
                        profile+="/different-actor";
                        ok=ok&&pendingSales().isEmpty();profile=priorProfile;
                        if(!ok||readRequest(file)!=sale){ok=false;break;}
                        // Exercise migration using a synthetic copy, keeping the real queued sale intact.
                        auto legacy="legacy-"+id+".json";
                        QFile old(outbox().filePath(legacy));
                        if(!old.open(QFile::WriteOnly)||old.write(QJsonDocument(sale).toJson())<1){ok=false;break;}
                        old.close();
                        if(readRequest(legacy)!=sale||!old.open(QFile::ReadOnly)||old.read(4)!="BM01"){ok=false;break;}
                        old.close();
                        if(!old.remove()||!inspectReports(click,entry)){ok=false;break;}
                        qInfo()<<"Local receipt reference, missing key, profile isolation, legacy encryption and pending report notices passed";
                        auto product=data.value("products")[0];
                        // The journal reserves stock, even without a response.
                        ok=!sale.isEmpty() && localQuote(Arr{Obj{{"product_id",product["id"]},
                            {"qty",product["stock"]}}},"").isEmpty();
                        if(ok){QCoreApplication::exit(42);return;}
                    }
                }
                ++part;stage=10;break;
            }
            case 41:
                ok=pendingSales().isEmpty()&&!disconnected && page=="home" && resumeStep()==1 &&
                    click("Plan && add-ons")&&click("Send request");break;
            case 42:
                if(!readyPackages.isEmpty()){
                    ok=click("Install "+readyPackages.at(0)["id"].toString());stage--;break;
                }
                if(!screens().contains("google")||!QFile::exists("entry-code")){stage--;break;}
                ok=resources.contains("google") && QFile::exists(":/modules/google/sheets.gs");
                if(ok)sync();break;
            case 43:{
                showPage("checkin");
                auto *events=section->findChild<QComboBox*>();
                ok=events&&events->count()>1;
                if(ok){events->setCurrentIndex(1);ok=click("Sync offline pass list");}
                break;
            }
            case 44:{
                QFile flag("offline"),token("entry-code");
                ok=flag.open(QFile::WriteOnly)&&token.open(QFile::ReadOnly)&&
                    entry("Gate","North")&&entry("Ticket code",QString::fromUtf8(token.readAll()))&&click("Review ticket");
                break;
            }
            case 45:{
                ok=disconnected&&entry("Gate","Changed")&&entry("Ticket code","wrong")&&click("Review ticket")
                   &&click("Confirm admission")&&pendingGates().size()==1;
                if(ok){
                    auto req=readRequest(pendingGates().first());
                    ok=!req.isEmpty()&&offlinePass(gateEvent,req.value("input")["token"].toString()).isEmpty();
                }
                QFile::remove("offline");
                if(ok)sync();break;
            }
            case 46:ok=pendingGates().isEmpty()&&click("Reports")&&click("HSN summary CSV");break;
            case 47:{
                ok=QDir().entryList({"Lenlu-hsn-summary*.csv"}).size()==1&&click("Performance")&&
                    click("Overall sales CSV")&&click("Staff CSV")&&click("Hourly CSV")&&click("Payments CSV");
                if(!ok)break;
                grab().save("performance.png");
                if(!inspectReports(click,entry)){ok=false;break;}
                reportDays=-1;showPage("receipts");
                ok=!click("Staff CSV");
                reportDays=0;reportFrom=reportTo=reportEnd();reportMethod="Cash";showPage("receipts");
                ok=ok&&click("View transactions")&&click("Export CSV")&&click("Clear filters");
                auto edits=scroll->widget()->findChildren<QDateEdit*>();
                for(auto *edit:edits)edit->setDate(reportEnd().addDays(-90));
                ok=ok&&edits.size()==2&&click("Apply dates");
                stage=470;break;
            }
            case 470:{
                ok=hasHistory()&&reportSales().size()==51&&reportSales().last()["id"]=="archive-50"&&
                    click("Performance")&&click("Z-report")&&
                    entry("Counted cash (₹)","10.00")&&click("Export CSV");stage=48;
                break;
            }
            case 48:
                ok=QDir().entryList({"Lenlu-z-report*.csv"}).size()==1&&click("Inventory")&&click("Edit")&&
                    entry("HSN / SAC","1905")&&click("Save product");break;
            case 49:ok=!historyLoaded.isValid()&&message->text().contains("Product saved")&&click("Bill generator");break;
            case 50:{
                ok=click("New bill")&&entry("Customer","Cedar")&&entry("Description","Delivery")&&
                    entry("Unit price (₹)","25.50")&&entry("Quantity","2")&&entry("Tax (%)","5")&&
                    entry("Discount (%)","10");
                stage=501;break;
            }
            case 501:{
                auto *live=paperPane?paperPane->findChild<QTextBrowser*>("invoiceDraft"):nullptr;
                static int attempts=0;
                if(!live||!live->toPlainText().contains("48.20")){
                    if(++attempts<6)stage=501;
                    else ok=false;
                    break;
                }
                grab().save("live-invoice.png");
                ok=preview("Preview invoice","invoice-preview","48.20")&&
                    entry("Quantity","1")&&entry("Tax (%)","0")&&entry("Discount (%)","0")&&click("Save bill");stage=51;break;
            }
            case 51:
                ok=click("Edit bill")&&entry("Notes","Collect at counter")&&click("Save bill");break;
            case 52:ok=click("View bill")&&preview("Preview invoice","saved-invoice","25.50")&&click("Save PDF");break;
            case 53:
                ok=QDir().entryList({"Lenlu-*.pdf"}).size()==2&&click("Back");break;
            case 54:{
                QFile probe("cache-rows");
                if(!probe.open(QFile::WriteOnly)){ok=false;break;}probe.close();
                showPage("bills");stage=541;break;
            }
            case 541:{
                if(cachedBills.size()!=50||cachedBills.first()["reference"]!="Probe-0"||cachedBills.last()["reference"]!="Probe-49"){
                    qWarning()<<"50 entry limit failed"<<cachedBills.size();ok=false;break;}
                for(QJsonValue row:cachedBills)if(row.toObject().contains("token")||row["document"].toObject().contains("payment"))ok=false;
                if(!ok)break;
                QFile probe("cache-bytes");
                if(!probe.open(QFile::WriteOnly)){ok=false;break;}probe.close();
                showPage("bills");stage=542;break;
            }
            case 542:{
                if(cachedBills.size()!=5){qWarning()<<"512KiB cap failed"<<cachedBills.size();ok=false;break;}
                QFile::remove("cache-rows");QFile::remove("cache-bytes");qInfo()<<"Bill cache limits and sensitive field removal passed";
                showPage("bills");stage=543;break;
            }
            case 543:
                ok=cachedBills.size()==1&&click("Customers")&&click("Add customer")&&entry("Name","Cedar rewards")
                    &&entry("Mobile number","+919876123456")&&entry("Email","loyalty@example.invalid")&&click("Add customer");
                break;
            case 544:{
                stage=55;
                ok=click("Orders")&&click("New order")&&entry("Customer","Cedar")&&
                    entry("Delivery address","North")&&click("New order");break;
            }
            case 55:{
                auto order=data.value("orders")[0];
                QString sku;
                for(QJsonValue p:data["products"].toArray())if(p["id"]==order["items"][0]["product_id"])sku=p["sku"].toString();
                ok=message->text().contains("Order created")&&!sku.isEmpty()&&click("Pack an order")&&
                    entry("Order tracking number",order["tracking"].toString())&&entry("Product barcode or SKU",sku)&&
                    click("Verify and pack one item");break;
            }
            case 56:{
                ok=message->text().contains("Packing unconfirmed")&&!packingRequest.isEmpty()&&
                    pendingPacks().size()==1&&readRequest(packFile())==packingRequest;
                if(ok){
                    showPage("pack");
                    ok=entry("Order tracking number","wrong-order")&&entry("Product barcode or SKU","wrong-item")
                        &&click("Verify and pack one item");
                }
                stage=560;break;
            }
            case 560:
                ok=message->text().contains("Packing unconfirmed")&&readRequest(packFile())==packingRequest;
                if(ok){rememberWorkspace();ok=testKeyring(true);settings.sync();}
                if(ok){timer->stop();qInfo()<<"PACK_RESTART_READY";return;}
                break;
            case 563:{
                bool hasCustomer=false,used=false;
                for(QJsonValue row:data["customers"].toArray())hasCustomer|=row["name"]=="Cedar rewards";
                for(const auto &rows:passLists)for(QJsonValue pass:rows)used|=pass["used_at"].isString();
                ok=disconnected&&page=="home"&&hasCustomer&&used&&resources.contains("google")&&
                    screens().contains("checkin")&&screens().contains("bills")&&screens().contains("pack")&&
                    cachedBills.size()==1&&cachedBills.first()["version"]==2&&
                    cachedBills.first()["document"]["notes"]=="Collect at counter"&&pendingPacks().size()==1;
                if(!ok){qWarning()<<"Offline recovery"<<disconnected<<hasCustomer<<used<<cachedBills.size()<<resources.keys();break;}
                showPage("bills");
                ok=click("New bill")&&entry("Customer","Offline customer")&&entry("Description","Offline line")&&
                    entry("Unit price (₹)","7.00")&&entry("Quantity","1")&&entry("Tax (%)","0")&&
                    entry("Discount (%)","0")&&click("Save bill")&&pendingEdits().size()==1;
                if(ok){
                    const auto edit=readRequest(pendingEdits().first());
                    ok=edit["path"]=="/studio/bills"&&edit["input"]["document"]["customer"]=="Offline customer";
                }
                if(ok){qInfo()<<"Offline restart restored edited invoice, customers, used passes and modules, and queued a manual bill";
                    QCoreApplication::exit(43);return;}
                break;
            }
            case 561:{
                ok=page=="home"&&pendingPacks().size()==1&&pendingEdits().isEmpty();
                if(!ok)break;
                auto key=journalKey;
                journalKey.clear();
                ok=!restorePacking()&&pendingPacks().size()==1;
                journalKey=key;
                if(!ok)break;
                showPage("pack");
                ok=!packingRequest.isEmpty()&&readRequest(packFile())==packingRequest&&click("Verify and pack one item");
                break;
            }
            case 562:
                ok=message->text().contains("Packing unconfirmed")&&pendingPacks().size()==1&&
                    click("Verify and pack one item");
                stage=70;break;
            case 70:
                stage=57;
                ok=pendingPacks().isEmpty()&&message->text().contains("Item packed")&&click("Events")&&click("Create private event")&&
                    entry("Event name","Native event")&&entry("Venue","New hall")&&entry("Capacity","8")&&
                    entry("People per pass","2")&&click("Add question")&&entry("Question","Team")&&
                    click("Create private event");break;
            case 57:
                ok=message->text().contains("Private event saved")&&click("Receipt studio")&&
                    click("Add custom text")&&click("Move up")&&preview("Preview receipt","studio-preview","105.00")&&click("Save receipt");break;
            case 58:
                ok=message->text().contains("Settings saved")&&click("Point of sale")&&click("Add to cart");break;
            case 59:{
                QComboBox *exchange=nullptr;
                for(auto *c:section->findChildren<QComboBox*>())if(c->accessibleName()=="Exchange credit note"&&c->isVisible())exchange=c;
                ok=exchange&&exchange->count()==2;
                if(ok){exchange->setCurrentIndex(1);emit exchange->activated(1);ok=click("Checkout");}
                stage=159;break;
            }
            case 159:ok=paymentWindow&&click("Complete sale");stage=60;break;
            case 60:{
                ok=message->text().contains("Sale completed")&&click("Orders");
                auto *orders=section->findChild<QListWidget*>();
                if(!ok||!orders){ok=false;break;}
                orders->setCurrentRow(0);ok=click("View order")&&click("Save packing slip");stage=62;break;
            }
            case 62:
                ok=QDir().entryList({"Lenlu-*-shipping-*.pdf"}).size()==1&&click("Back")&&click("Inventory")
                    &&click("Label")&&click("Save QR code")&&QDir().entryList({"Lenlu-*-qr-*.png"}).size()==1
                    &&click("Back")&&click("Customers");break;
            case 63:{
                auto *people=section->findChild<QListWidget*>();
                if(!people){ok=false;break;}
                for(int i=0;i<people->count();i++)if(people->item(i)->text().contains("Cedar rewards"))people->setCurrentRow(i);
                ok=click("View customer")&&click("Loyalty card");break;
            }
            case 64:{
                ok=click("Save QR code");auto files=QDir().entryList({"Lenlu-loyalty-*.png"});
                if(!ok||files.size()!=1){ok=false;break;}
                auto token=decodeCode(QImage(files.first()));
                ok=token.startsWith("tm1.")&&click("Back")&&click("Point of sale")&&entry("Find product",token)&&click("Add to cart");
                break;
            }
            case 65:
                ok=!customerId.isEmpty()&&registerCustomer&&registerCustomer->currentText().contains("Cedar rewards")&&click("Overview");
                resize(380,800);stage=13;break;
            case 13:{
                static int position=-1;
                if(position<0){
                    grab().save("mobile.png");
                    if(!menu->isVisible()){ok=false;break;}
                    timer->setInterval(110);
                }
                static const QList<int> widths{320,360,390,600,768,799,800,900,1024,1120,1250,1440,1920};
                auto pages=screens();
                if(position>=0){
                    QString id=page+"-"+number(width());
                    if(width()==320||width()==768||width()==1250||width()==1920)grab().save(id+".png");
                    if(scroll->widget()->width()>scroll->viewport()->width()+1 ||
                       (section && section->widget()->width()>section->viewport()->width()+1)){
                        QFile issue("bounds.txt");issue.open(QFile::Append);
                        issue.write((id+" size "+number(scroll->widget()->width())+" vs "+number(scroll->viewport()->width())+
                         " content "+number(section->widget()->width())+" vs "+number(section->viewport()->width())+"\n").toUtf8());
                    }
                }
                position++;
                if(position<pages.size()*widths.size()){
                    resize(widths[position/pages.size()],850);
                    showPage(pages[position%pages.size()]);stage--;break;
                }
                QFile marker("downgrade");
                ok=!QFile::exists("bounds.txt") && marker.open(QFile::WriteOnly);
                stage=61;break;
            }
            case 61:{
                if(str("plan")!="Free"){stage--;break;}
                ok=screens().contains("sale")&&!screens().contains("google")&&!screens().contains("events")
                    &&!screens().contains("orders")&&passLists.isEmpty()
                    &&!resources.contains("google")&&!QFile::exists(":/modules/google/sheets.gs");
                for(QString id:{"google","events","commerce"})
                    for(QString type:{".json",".rcc"})ok=ok&&!QFile::exists("test-cores/"+id+type);
                ok=ok&&click("Sign out");stage=14;break;
            }
            case 14:ok=profile.isEmpty();if(ok){QCoreApplication::exit(0);return;}break;
            default:ok=false;
            }
            if(!ok){
                grab().save("failure.png");
                QFile f("failure.txt");f.open(QIODevice::WriteOnly);
                f.write((QString::number(stage-1)+" "+page+" "+message->text()).toUtf8());
                qWarning()<<"UI check failed"<<stage-1<<page<<message->text();
                QCoreApplication::exit(1);
            }
        });
        timer->start(280);
        QTimer::singleShot(240000,this,[]{QCoreApplication::exit(2);});
    }
