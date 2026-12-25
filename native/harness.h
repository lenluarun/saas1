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
                grab().save("login.png");
                entry("Email","shop@example.invalid");
                entry("Password",qEnvironmentVariable("BM_TEST_PASSWORD"));
                scroll->widget()->findChild<QCheckBox*>()->setChecked(true);
                ok=click("Accept and continue")||click("Sign in");break;
            case 1:ok=page=="setup"&&click("Skip");break;
            case 2:ok=click("Set up later");break;
            case 3:grab().save("overview.png");ok=page=="home"&&!screens().contains("events")&&click("Inventory")&&click("Put away");break;
            case 4:ok=click("Load batches");break;
            case 5:ok=entry("Shelf or bin","Rack 2")&&click("Put away");break;
            case 6:ok=message->text().contains("location saved")&&click("Point of sale");break;
            case 7:grab().save("pos.png");ok=click("Add to cart");break;
            case 8:{
                auto *confirm=scroll->widget()->findChild<QCheckBox*>();
                if(!confirm){ok=false;break;}
                confirm->setChecked(true);ok=click("Complete sale");break;
            }
            case 9:ok=cart.isEmpty()&&message->text().contains("Sale completed")&&click("Plan && add-ons");break;
            case 10:ok=click("Send request");break;
            case 11:ok=message->text().contains("Request sent")&&click("Check for approved packages");break;
            case 12:ok=screens().contains("google")&&click("Overview");resize(380,800);break;
            case 13:{
                static int position=-1;
                if(position<0){
                    grab().save("mobile.png");
                    if(!menu->isVisible()){ok=false;break;}
                    timer->setInterval(110);
                }
                static const QList<int> widths{320,390,768,900,1250};
                auto pages=screens();
                if(position>=0){
                    QString id=page+"-"+number(width());
                    if(width()==320||width()==1250)grab().save(id+".png");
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
        QTimer::singleShot(60000,this,[]{QCoreApplication::exit(2);});
    }
