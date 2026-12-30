// Runs in phase three against a disposable directory, never compiled for distribution.
#ifdef BM_DEVICE_ONLY
        auto deviceChecks=[=](){
            auto expect=[&](bool ok,int line){if(!ok)qWarning()<<"Device check failed"<<line<<message->text();return ok;};
#define DEVICE_TEST(x) if(!expect((x),__LINE__))return false
            QFile backup(outbox().filePath(deviceFile()));DEVICE_TEST(backup.open(QIODevice::ReadOnly));
            auto bytes=backup.readAll();backup.close();auto original=deviceState;
            DEVICE_TEST(backupState(bytes)==original);
            DEVICE_TEST(!restoreDevice(bytes));
            {
                auto otherKey=journalKey;otherKey[0]^=1;
                QScopedValueRollback<QByteArray> changedKey(journalKey,otherKey);
                DEVICE_TEST(backupState(bytes).isEmpty());
            }
            Obj legacy=original;legacy["customers"]=QJsonValue(QJsonValue::Null);
            DEVICE_TEST(deviceState==original);
            auto damaged=bytes;damaged[damaged.size()-1]^=1;
            DEVICE_TEST(backupState(damaged).isEmpty()&&backupState("BM01").isEmpty());
            auto business=account["tenant"].toString();account["tenant"]="another-shop";
            DEVICE_TEST(backupState(bytes).isEmpty());account["tenant"]=business;
            auto actor=account["actor"].toString();account["actor"]="other-operator";
            DEVICE_TEST(backupState(bytes).isEmpty());account["actor"]=actor;
            auto folder=QDir::currentPath();auto blank=folder+"/restore-"+uuid();
            DEVICE_TEST(QDir().mkpath(blank)&&QDir::setCurrent(blank)&&loadDevice()&&emptyDevice());
            DEVICE_TEST(!restoreDevice(damaged)&&emptyDevice()&&restoreDevice(bytes)&&deviceState==original);
            DEVICE_TEST(storeDevice(legacy));
            QFile old(outbox().filePath(deviceFile()));DEVICE_TEST(old.open(QIODevice::ReadOnly)&&backupState(old.readAll())==deviceState);
            old.close();
            DEVICE_TEST(loadDevice()&&!restoreDevice(bytes)&&QDir::setCurrent(folder)&&loadDevice()&&deviceState==original);
            qInfo()<<"Verified restore, wrong business, wrong operator, tampering and overwrite refusal";
            auto post=[&](QString kind,Obj input,QString id=QString()){
                Obj reply;bool good=false;QString error;
                auto path=kind.startsWith("/")?kind:"/action/"+kind;
                api(path,path.startsWith("/action/")?Obj{{"id",id.isEmpty()?uuid():id},{"input",input}}:input,
                    [&](QJsonValue v){reply=v.toObject();good=true;},false,[&](int,QString e){error=e;});
                if(!good&&!error.isEmpty())qInfo()<<kind<<error;
                reply["succeeded"]=good;return reply;
            };
            auto ok=[](Obj r){return r["succeeded"].toBool();};
            auto product=data["products"].toArray().at(0).toObject();auto id=text(product,"id");
            auto sale=data["sales"].toArray().at(0).toObject();auto saved=text(sale,"id");
            auto stock=[&]{return availableStock(data["products"].toArray().at(0).toObject());};
            auto lines=[&](double qty){return Arr{Obj{{"product_id",id},{"qty",qty}}};};
            auto refund=[&](QString ref,double qty,int revision,int total){
                return Obj{{"id",ref},{"items",lines(qty)},{"confirmed",true},{"revision",revision},{"amount",total}};
            };
            DEVICE_TEST(stock()==3);
            showPage("inventory");DEVICE_TEST(click("Batches")&&click("Receive stock")&&page=="receive");
            DEVICE_TEST(entry("Batch or lot number","FRESH")&&entry("Expiry date (optional)",stockDate().addDays(1).toString(Qt::ISODate))&&
                        entry("Quantity","2")&&click("Receive stock")&&stock()==5);
            showPage("inventory");DEVICE_TEST(click("Put away")&&entry("Shelf or bin","Rack 7")&&click("Put away"));
            auto lot=loadedLots.at(0).toObject();
            DEVICE_TEST(lot["bins"].toArray().size()==1);
            Obj move{{"lot",lot["id"]},{"product_id",id},{"quantity",1},{"from","Rack 7"},{"location","Rack 8"}};
            DEVICE_TEST(ok(post("putAway",move))&&!ok(post("putAway",move)));
            Obj expired{{"product_id",id},{"quantity",3},{"batch","OLD"},{"expiry",stockDate().addDays(-1).toString(Qt::ISODate)}};
            auto key=uuid();DEVICE_TEST(ok(post("receive",expired,key))&&ok(post("receive",expired,key))&&stock()==5);
            expired["expiry"]="";DEVICE_TEST(!ok(post("receive",expired))&&data["products"].toArray().at(0)["stock"]==8);
            auto cartId=uuid();DEVICE_TEST(ok(post("hold",{{"items",lines(1)},{"name","Held cart"}},cartId)));
            DEVICE_TEST(post("resume",{{"id",cartId}}).value("items")==lines(1)&&!ok(post("resume",{{"id",cartId}})));
            auto first=refund(saved,1,0,1000);
            DEVICE_TEST(!ok(post("returnItems",refund(saved,1,0,1001)))&&!ok(post("returnItems",refund(saved,0.5,0,500))));
            DEVICE_TEST(post("/native/return-quote",first).value("total")==1000&&ok(post("returnItems",first))&&stock()==6);
            DEVICE_TEST(!ok(post("returnItems",first))&&ok(post("returnItems",refund(saved,1,1,1000)))&&stock()==7);
            Obj checkout{{"items",lines(2)},{"payments",Arr{Obj{{"method","Wallet"},{"amount",999}},Obj{{"method","Cash"},{"amount",1001}}}},
                         {"phone","9876543210"},{"exchange",Obj{{"id",saved},{"reference","CN-POS-1-1"}}}};
            auto replacement=uuid();DEVICE_TEST(ok(post("sale",checkout,replacement))&&stock()==5&&!ok(post("sale",checkout)));
            DEVICE_TEST(loadedLots.at(1)["quantity"]==0&&loadedLots.at(2)["quantity"]==3);
            auto member=deviceState["customers"].toArray().at(0).toObject();
            DEVICE_TEST(member["points"]==20&&ok(post("/loyalty",{{"token","bm-member:"+text(member,"id")}})));
            auto credit=refund(replacement,1,0,1000);DEVICE_TEST(ok(post("returnItems",credit)));
            DEVICE_TEST(ok(post("returnItems",refund(replacement,1,1,1000)))&&deviceState["customers"].toArray().at(0)["points"]==0);
            DEVICE_TEST(!ok(post("sale",{{"items",lines(1)},{"customer_id",member["id"]},
                {"payments",Arr{Obj{{"method","Store credit"},{"amount",1000}}}}})));
            // Seed only this disposable profile. Real customer edits cannot issue credit.
            auto funded=deviceState;
            auto members=funded["customers"].toArray();
            member=members.at(0).toObject();member["wallet"]=1500;members[0]=member;funded["customers"]=members;
            DEVICE_TEST(storeDevice(funded));
            auto balance=[&]{return deviceState["customers"].toArray().at(0)["wallet"].toInteger();};
            Obj split{{"items",lines(2)},{"customer_id",member["id"]},
                      {"payments",Arr{Obj{{"method","Store credit"},{"amount",1200}},Obj{{"method","Cash"},{"amount",800}}}}};
            auto tender=uuid();DEVICE_TEST(ok(post("sale",split,tender))&&stock()==5&&balance()==300);
            DEVICE_TEST(ok(post("sale",split,tender))&&balance()==300&&!ok(post("sale",split))&&stock()==5);
            auto partial=refund(tender,1,0,1000);
            auto quoted=post("/native/return-quote",partial);
            DEVICE_TEST(ok(quoted)&&quoted["payments"].toArray().size()==2&&balance()==300);
            auto refundId=uuid();
            DEVICE_TEST(ok(post("returnItems",partial,refundId))&&balance()==900&&stock()==6);
            DEVICE_TEST(ok(post("returnItems",partial,refundId))&&!ok(post("returnItems",partial))&&balance()==900);
            DEVICE_TEST(ok(post("returnItems",refund(tender,1,1,1000)))&&stock()==7&&balance()==1500);
            DEVICE_TEST(loadDevice()&&balance()==1500&&deviceState["customers"].toArray().at(0)["points"]==0);
            qInfo()<<"Verified funded store credit, mixed payment, partial refunds, retries and readback";
            qInfo()<<"Verified lots, shelf transfer, expiry, holds, refunds, exchanges, loyalty and insufficient credit";
            DEVICE_TEST(screens().contains("pack")&&screens().contains("bookings"));
            DEVICE_TEST(ok(post("newOrder",{{"items",lines(1)},{"customer","Test buyer"},{"address","Private fixture"}})));
            auto order=deviceState["orders"].toArray().at(0).toObject();
            Obj pack{{"tracking",order["tracking"]},{"code","unknown"}};
            DEVICE_TEST(!ok(post("pack",pack)));pack["code"]=product["sku"];auto packing=uuid();
            DEVICE_TEST(post("pack",pack,packing).value("done").toBool()&&ok(post("pack",pack,packing))&&!ok(post("pack",pack))&&stock()==6);
            auto eventId=uuid();auto now=QDateTime::currentDateTimeUtc();
            Obj event{{"name","Private event"},{"venue","Hall"},{"starts_at",now.addSecs(-10).toString(Qt::ISODate)},
                      {"ends_at",now.addDays(1).toString(Qt::ISODate)},{"tiers",Arr{Obj{{"name","General"},{"price",1000},{"capacity",1},{"group",1}}}}};
            DEVICE_TEST(ok(post("event",event,eventId)));
            Obj issue{{"event_id",eventId},{"holder","Synthetic holder"},{"tier","General"},{"payment","Cash"}};
            auto pass=post("issue",issue);DEVICE_TEST(ok(pass)&&!ok(post("issue",issue))&&deviceState["bookings"].toArray().size()==1);
            Obj admission{{"event_id",eventId},{"token",pass["number"]},{"gate","A"}};
            auto scan=uuid();
            DEVICE_TEST(post("/verify-ticket",admission).value("status")=="review"&&post("checkin",admission,scan).value("status")=="valid"&&
                post("checkin",admission,scan).value("status")=="valid"&&post("checkin",admission).value("status")=="duplicate");
            DEVICE_TEST(ok(post("deleteEvent",issue))&&post("/verify-ticket",admission).value("status")=="invalid"&&ok(post("restoreEvent",issue)));
            auto prior=deviceState;DEVICE_TEST(loadDevice()&&deviceState==prior);
            qInfo()<<"Verified local packing, event capacity, ticket review, repeated admission and durable readback";
            return true;
#undef DEVICE_TEST
        };
#endif
