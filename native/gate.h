    // Pass manifests share the encrypted device cache. Admissions and replay
    // operation share one atomic record, so a crash cannot separate them.
    QMap<QString,Arr> passLists;
    QString gateEvent,gateName;
    QSet<QString> gateConflicts;
    QStringList pendingGates() const {
        return outbox().entryList({"entry-*.bm"},QDir::Files|QDir::NoSymLinks,QDir::Name);
    }
    void markAdmitted(QString event,QString token,QString gate){
        if(event.isEmpty()){
            for(const auto &key:passLists.keys())markAdmitted(key,token,gate);
            return;
        }
        auto digest=hashOf(token.toUtf8());
        if(!passLists.contains(event))return;
        auto &list=passLists[event];
        for(int i=0;i<list.size();i++){
            auto p=list.at(i).toObject();
            if(p["digest"]!=digest && p["shortHash"]!=digest)continue;
            p["used_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            p["gate"]=gate;list[i]=p;
        }
    }
    void replayPending(){
        if(waiting || profile.isEmpty() || disconnected)return;
        if(screens().contains("checkin"))for(const auto &name:pendingGates()){
            if(gateConflicts.contains(name))continue;
            const auto request=readRequest(name);
            if(request.isEmpty()){gateConflicts.insert(name);notice("Cannot read a pending admission.");continue;}
            api("/action/checkin",request,[=](QJsonValue result){
                auto input=request["input"].toObject();
                if(result["status"]=="valid" && outbox().remove(name)){
                    markAdmitted(text(input,"event_id"),text(input,"token"),text(input,"gate"));
                    notice("Gate admission synchronized.");
                }else{
                    gateConflicts.insert(name);
                    notice("Admission needs review · "+result["status"].toString()+" · "+text(input,"gate"));
                }
                replayPending();
            },true,[=](int status,QString error){
                if(status==400||status==409)gateConflicts.insert(name);
                notice("Admission pending · "+error);
            });
            return;
        }
        for(auto name:pendingEdits()){
            if(rejected.contains(name))continue;
            auto request=readRequest(name);
            if(request.isEmpty()||!screens().contains(request["path"]=="/studio/bills"?"bills":"putAway"))continue;
            dispatchEdit(name,request,"Change synchronized.",true);return;
        }
        if(!pendingSales().isEmpty())replaySale();
    }
    Obj offlinePass(QString event,QString code){
        if(event.isEmpty()||!passLists.contains(event)){
            notice("Choose an event and sync its pass list while online.");return {};
        }
        auto digest=hashOf(code.toUtf8());
        Obj pass;
        for(QJsonValue p:passLists.value(event)){
            if(p["digest"]!=digest && p["shortHash"]!=digest)continue;
            if(!pass.isEmpty()){notice("Ambiguous code. Verify online.");return {};}
            pass=p.toObject();
        }
        auto start=QDateTime::fromString(text(pass,"starts_at"),Qt::ISODate);
        auto end=QDateTime::fromString(text(pass,"ends_at"),Qt::ISODate);
        auto now=QDateTime::currentDateTimeUtc();
        if(pass.isEmpty()||!start.isValid()||!end.isValid()||start>now||end<=now){
            notice("Invalid ticket or outside event hours.");return {};
        }
        if(pass["used_at"].isString()){notice("Already admitted · "+text(pass,"gate"));return {};}
        for(const auto &name:pendingGates()){
            const auto pending=readRequest(name);
            if(pending.isEmpty()){notice("Check the pending admission queue first.");return {};}
            auto hash=hashOf(pending.value("input")["token"].toString().toUtf8());
            if(pass["digest"]==hash||pass["shortHash"]==hash){notice("Already admitted on this device.");return {};}
        }
        return pass;
    }
    void reviewPass(Obj pass,QString event,QString code,bool offline,QBoxLayout *host,QLineEdit *entry){
        if(entry->property("reviewing").toBool())return;
        const auto reviewedGate=gateName;
        entry->setProperty("reviewing",true);
        auto *box=card(host);
        auto *panel=box->parentWidget();
        auto dismiss=[=]{
            entry->setProperty("reviewing",false);entry->clear();panel->hide();panel->deleteLater();
        };
        label(box,offline?"Offline admission":"Review ticket","brand");
        label(box,text(pass,"holder"));
        label(box,text(pass,"tier")+" · Admit "+number(pass["admit"].toInt()));
        for(QJsonValue answer:pass["answers"].toArray())
            label(box,answer["label"].toString()+" · "+answer["value"].toString());
        if(offline)label(box,"Other gates and transfers may have changed since the last sync.","muted");
        auto id=uuid();
        button(box,"Confirm admission",[=]{
            if(!panel->isVisible()||!entry->property("reviewing").toBool())return;
            Obj input{{"gate",reviewedGate},{"token",code},{"event_id",event}};
            if(offline){
                if(offlinePass(event,code).isEmpty())return;
                input["offlineAt"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            }
            Obj request{{"actor",str("actor")},{"tenant",str("tenant")},{"id",id},{"input",input}};
            if(str("storage")=="local"){
                api("/action/checkin",request,[=](QJsonValue result){
                    dismiss();notice(result["status"]=="valid"?"Admitted · "+reviewedGate:"Do not admit · "+result["status"].toString());
                });return;
            }
            auto name="entry-"+QString::number(QDateTime::currentMSecsSinceEpoch())+"-"+id+".bm";
            if(!saveRequest(name,request)){notice("Unable to save admission. Do not admit.");return;}
            if(offline){
                markAdmitted(event,code,reviewedGate);
                dismiss();notice("Admitted offline · Pending synchronization");return;
            }
            api("/action/checkin",request,[=](QJsonValue result){
                auto status=result["status"].toString();
                if(status=="valid"||status=="duplicate")markAdmitted(event,code,reviewedGate);
                outbox().remove(name);
                dismiss();notice(status=="valid"?"Admitted · "+reviewedGate:"Do not admit · "+status+" "+result["gate"].toString());
                rememberWorkspace();
            },false,[=](int,QString){
                dismiss();notice("Admission unconfirmed. Do not rescan. Refresh to reconcile.");
            });
        },"primary");
        button(box,"Cancel",dismiss);
        QTimer::singleShot(0,panel,[=]{if(section)section->ensureWidgetVisible(panel);});
    }
    void gateControls(QBoxLayout *box,QLineEdit *first,QLineEdit *second,QComboBox *event){
        first->setText(gateName);
        event->setAccessibleName("Event");
        event->setCurrentIndex(qMax(0,event->findData(gateEvent)));
        connect(event,&QComboBox::currentIndexChanged,this,[=]{gateEvent=event->currentData().toString();});
        if(str("storage")=="local")label(box,"This device verifies passes issued here. Use the same device for admission.","muted");
        else button(box,"Sync offline pass list",[=]{
            auto key=event->currentData().toString();
            if(key.isEmpty()){notice("Choose an event.");return;}
            api("/passlist/"+QUrl::toPercentEncoding(key),{},[=](QJsonValue rows){
                if(!rows.isArray()){notice("Pass list unavailable.");return;}
                passLists[key]=rows.toArray();
                rememberWorkspace();
                notice(number(rows.toArray().size())+" passes synced for this session.");
            });
        });
        auto *review=button(box,"Review ticket",[=]{
            if(second->property("reviewing").toBool())return;
            auto code=second->text().trimmed();
            if(code.startsWith(origin+"/pass/"))code=code.mid(origin.size()+6);
            auto key=event->currentData().toString();
            gateName=first->text().trimmed();
            if(code.isEmpty()||gateName.isEmpty()){notice("Enter a gate and ticket code.");return;}
            auto local=[=]{
                auto pass=offlinePass(key,code);
                if(!pass.isEmpty())reviewPass(pass,key,code,true,box,second);
            };
            if(disconnected&&str("storage")!="local"){local();return;}
            api("/verify-ticket",{{"token",code},{"event_id",key}},[=](QJsonValue result){
                if(result["status"]!="review"){
                    notice("Do not admit · "+result["status"].toString()+" "+result["gate"].toString());return;
                }
                reviewPass(result.toObject(),key,code,false,box,second);
            },false,[=](int status,QString error){
                if(!status){disconnected=true;local();}else notice(error);
            });
        },"primary");
        connect(second,&QLineEdit::returnPressed,review,&QPushButton::click);
        for(const auto &name:pendingGates()){
            auto request=readRequest(name);
            label(box,(gateConflicts.contains(name)?"Review conflict · ":"Pending · ")+
                request.value("input")["gate"].toString()+" · "+text(request,"id").left(8),"muted");
        }
    }
