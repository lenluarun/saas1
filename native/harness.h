    // Only compiled for a dedicated test build. No credentials in release code.
    void startHarness(){
        auto *timer=new QTimer(this);
        int stage=0;
        auto click=[this](QString name){
            for(auto *b:scroll->widget()->findChildren<QPushButton*>())
                if((b->text()==name||b->accessibleName()==name) && b->isVisible() && b->objectName()!="active"){b->click();return true;}
            return false;
        };
        auto entry=[this](QString name,QString value){
            for(auto *e:scroll->widget()->findChildren<QLineEdit*>())
                if(e->accessibleName()==name){e->setText(value);return true;}
            return false;
        };
        connect(timer,&QTimer::timeout,this,[=]()mutable{
            if(waiting)return;
            bool ok=true;
            switch(stage++){
            case 0:
                ok=decodeCode(QImage("scanner-test.png"))=="Lenlu BM camera check";
                if(!ok)break;
                grab().save("login.png");
                entry("Email","shop@example.invalid");
                entry("Password",qEnvironmentVariable("BM_TEST_PASSWORD"));
                scroll->widget()->findChild<QCheckBox*>()->setChecked(true);
                ok=click("Accept and continue")||click("Sign in");break;
            case 1:ok=page=="setup"&&click("Skip");break;
            case 2:ok=click("Set up later");break;
            case 3:
                grab().save("overview.png");
                ok=page=="home"&&!screens().contains("events")&&click("Settings")&&click("Resume business setup")
                    &&step==1&&click("Set up later")&&click("Inventory")&&click("Put away");break;
            case 4:ok=click("Load batches");break;
            case 5:ok=entry("Shelf or bin","Rack 2")&&click("Put away");break;
            case 6:ok=message->text().contains("location saved")&&click("Point of sale");break;
            case 7:grab().save("pos.png");ok=click("Add to cart");break;
            case 8:{
                auto *confirm=scroll->widget()->findChild<QCheckBox*>();
                if(!confirm){ok=false;break;}
                confirm->setChecked(true);ok=click("Complete sale");break;
            }
            case 9:{
                static int part=0;
                if(part==0){
                    ok=cart.isEmpty()&&message->text().contains("Sale completed")&&click("Find receipt");
                    if(ok)ok=entry("Invoice number or receipt QR",data.value("sales")[0]["reference"].toString())&&click("Find receipt");
                }else if(part==1)ok=click("ESC/POS");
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
                    ok=flag.open(QFile::WriteOnly)&&click("Point of sale")&&click("Add to cart");
                }else if(part==1){
                    auto *confirm=scroll->widget()->findChild<QCheckBox*>();
                    ok=disconnected&&confirm;
                    if(ok){
                        confirm->setChecked(true);
                        ok=click("Complete sale")&&cart.isEmpty()&&pendingSales().size()==1;
                    }
                    QFile::remove("offline");
                    if(ok)sync();
                }else ok=pendingSales().isEmpty()&&!disconnected&&click("Plan && add-ons")&&click("Send request");
                if(part++<2)stage--;
                break;
            }
            case 11:
                if(!screens().contains("google"))stage--;
                else ok=resources.contains("google") && QFile::exists(":/modules/google/sheets.gs");
                break;
            case 12:ok=screens().contains("google")&&click("Overview");resize(380,800);break;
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
                ok=!QFile::exists("bounds.txt") && click("Sign out");break;
            }
            case 14:ok=profile.isEmpty();if(ok){QCoreApplication::exit(0);return;}break;
            default:ok=false;
            }
            if(!ok){
                grab().save("failure.png");
                QFile f("failure.txt");f.open(QIODevice::WriteOnly);
                f.write((QString::number(stage-1)+" "+page+" "+message->text()).toUtf8());
                QCoreApplication::exit(1);
            }
        });
        timer->start(280);
        QTimer::singleShot(240000,this,[]{QCoreApplication::exit(2);});
    }
