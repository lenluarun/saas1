// Compiled only into the loopback test app. Exercise real controls and timers.
        const bool local=QStringLiteral(BM_EDITION)=="local";
        refresh.setInterval(60000);
        QPointer<QLineEdit> draft;
        QPointer<QWidget> dashboard;
        QString queued;
        QElapsedTimer idle;
        // Catch even brief foreground loading during silent refreshes.
        struct Watch final: QObject {
            bool armed=false;
            bool flashed=false;
            bool eventFilter(QObject *target,QEvent *event) override {
                if(armed && (event->type()==QEvent::Show ||
                    (event->type()==QEvent::EnabledChange && !static_cast<QWidget*>(target)->isEnabled())))
                    flashed=true;
                return false;
            }
        };
        auto *watch=new Watch;
        watch->setParent(this);
        message->installEventFilter(watch);
        scroll->installEventFilter(watch);
        connect(timer,&QTimer::timeout,this,[=]()mutable{
            if(waiting)return;
            auto check=[&](bool ok){
                if(!ok){
                    qWarning()<<"BM_LOGIN_FAIL"<<BM_EDITION<<"stage"<<stage-1<<page<<message->text();
                    timer->stop();QCoreApplication::exit(1);
                }
                return ok;
            };
            switch(stage++){
            case 0:
            case 4:
                if(!check(profile.isEmpty()&&entry("Email","owner@example.invalid")&&
                          entry("Password","example-only-test-pass")))return;
                for(auto *box:scroll->widget()->findChildren<QCheckBox*>())box->setChecked(true);
                check(click("Accept and continue")||click("Sign in"));
                break;
            case 1:
                if(!check(page=="setup"&&str("storage")==BM_EDITION&&deadline.isActive()&&
                          deadline.interval()==3600000&&sessionEnd.isValid()))return;
                for(auto *field:scroll->widget()->findChildren<QLineEdit*>())
                    if(field->accessibleName()=="Business name")draft=field;
                if(!check(!draft.isNull()))return;
                draft->setText("Unsaved draft");
                idle.start();
                watch->armed=true;
                sync(true);
                break;
            case 2:
                if(!check(!watch->flashed&&draft&&draft->isVisible()&&draft->text()=="Unsaved draft"&&
                          page=="setup"&&scroll->isEnabled()))return;
                if(!check(refresh.isActive()&&!message->text().contains("Connecting")))return;
                if(idle.elapsed()<130000){--stage;break;}
                watch->armed=false;
                check(click("Set up later"));
                break;
            case 3:
                if(!check(page=="home"))return;
                if(!local){
                    const auto id=uuid();
                    queued="edit-1-"+id+".bm";
                    Obj input{{"operation",id},{"version",0},{"document",Obj{{"customer","Synthetic"}}}};
                    Obj request{{"tenant",str("tenant")},{"actor",str("actor")},{"path","/studio/bills"},
                                {"id",id},{"input",input}};
                    if(!check(saveRequest(queued,request)))return;
                    lockedEdit=queued;
                }
                check(click("Sign out"));
                break;
            case 5:
            case 6:
                if(!check(page=="home"&&scroll->isEnabled()&&profile=="shop/owner"))return;
                if(!local&&!check(syncedEdits.contains(queued)&&outbox().exists(queued)&&pendingEdits().isEmpty()))return;
                if(stage==6){check(click("Refresh"));break;}
                dashboard=scroll->widget();
                watch->armed=true;
                for(int n=0;n<64;++n){
                    if(!check(QMetaObject::invokeMethod(&deadline,"timeout",Qt::DirectConnection)))return;
                    checkWorkspace(true);
                    if(!check(!waiting&&scroll->isEnabled()))return;
                }
                sync(true);
                break;
            case 7:
                if(!check(dashboard&&dashboard==scroll->widget()&&!watch->flashed))return;
                if(!local&&!check(outbox().exists(queued)&&pendingEdits().isEmpty()))return;
                lockedEdit.clear();
                sync(true);
                break;
            case 8:
                if(!check(syncedEdits.isEmpty()&&(local||!outbox().exists(queued))&&
                          dashboard&&dashboard==scroll->widget()))return;
                sessionEnd=QDateTime::currentDateTimeUtc().addSecs(30);
                checkWorkspace(false);
                if(!check(waiting&&scroll->isEnabled()))return;
                idle.start();
                break;
            case 9:
                if(!check(!watch->flashed&&dashboard&&dashboard==scroll->widget()&&page=="home"&&
                          scroll->isEnabled()&&!message->text().contains("Connecting")&&refresh.isActive()&&
                          sessionEnd>QDateTime::currentDateTimeUtc().addSecs(90)))return;
                if(idle.elapsed()<130000){--stage;break;}
                watch->armed=false;
                qInfo()<<"BM_LOGIN_STABLE"<<BM_EDITION<<idle.elapsed();
                check(click("Sign out"));
                break;
            case 10:
                if(!check(profile.isEmpty()&&!refresh.isActive()&&!deadline.isActive()))return;
                qInfo()<<"BM_LOGIN_PASS"<<BM_EDITION;
                timer->stop();
#ifdef Q_OS_ANDROID
                {
                    // Report success only after the last signed-out state is verified.
                    // Use an empty cookie jar and the test server on loopback.
                    auto *reports=new QNetworkAccessManager(this);
                    QNetworkRequest result{QUrl(origin+"/test/pass")};
                    result.setRawHeader("X-BM-Edition",BM_EDITION);
                    auto *sent=reports->get(result);
                    connect(sent,&QNetworkReply::finished,this,[sent]{
                        QCoreApplication::exit(sent->error()==QNetworkReply::NoError?0:1);
                    });
                }
#else
                QCoreApplication::exit(0);
#endif
                break;
            }
        });
        QTimer::singleShot(350000,this,[]{qWarning()<<"BM_LOGIN_TIMEOUT";QCoreApplication::exit(2);});
        timer->start(250);
