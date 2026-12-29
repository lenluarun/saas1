bool rememberDevice=false, restoring=false;
    Obj savedLogin;
    QDateTime sessionEnd, offlineEnd;
    const QString cacheId="00000000-0000-4000-8000-000000000001";
    QString cacheFile() const {return "workspace-"+cacheId+".bm";}
    static QDateTime offlineLimit(QDateTime saved,QDateTime session,QString expires){
        if(!saved.isValid()||!session.isValid())return {};
        auto limit=qMin(session,saved.addSecs(12*3600));
        if(expires.isEmpty())return limit;
        auto license=QDateTime::fromString(expires,Qt::ISODate);
        return license.isValid()?qMin(limit,license):QDateTime{};
    }
    void rememberWorkspace(){
        if(!rememberDevice || disconnected || profile.isEmpty())return;
        for(const auto &cookie:net.cookieJar()->cookiesForUrl(QUrl(origin+"/api/"))){
            if(cookie.name()!="tm_session"||!cookie.isHttpOnly())continue;
#if defined(BM_INTEGRATION_TEST)
            if(!qEnvironmentVariableIsSet("BM_TEST_SAVE_SESSION") || QUrl(origin).host()!="127.0.0.1")return;
#elif !defined(BM_LOCAL_STAGE)
            if(!cookie.isSecure())continue;
#endif
            sessionEnd=cookie.expirationDate().toUTC();
            if(!sessionEnd.isValid() || sessionEnd<=QDateTime::currentDateTimeUtc())return;
            Obj login{{"origin",origin},{"token",QString::fromLatin1(cookie.value())},
                      {"until",sessionEnd.toString(Qt::ISODate)},{"tenant",str("tenant")},{"actor",str("actor")}};
            auto now=QDateTime::currentDateTimeUtc();
            offlineEnd=offlineLimit(now,sessionEnd,str("expires"));
            if(journalKey.size()==32){
                Obj passes;
                for(auto it=passLists.cbegin();it!=passLists.cend();++it)passes.insert(it.key(),it.value());
                Obj snapshot{{"account",account},{"data",data},{"ready",readyPackages},{"passes",passes},
                        {"saved",now.toString(Qt::ISODate)},{"until",offlineEnd.toString(Qt::ISODate)}};
                if(screens().contains("bills") && !billsSynced.isEmpty()){
                    snapshot["cachedBills"]=cachedBills;
                    snapshot["billsSynced"]=billsSynced;
                }
                if(saveRequest(cacheFile(),{{"tenant",str("tenant")},{"actor",str("actor")},
                                             {"id",cacheId},{"input",snapshot}})){
                    login["key"]=QString::fromLatin1(journalKey.toHex());
                    login["proof"]=hashOf(QJsonDocument(snapshot).toJson(QJsonDocument::Compact));
                }else notice("Offline snapshot unavailable. Check local storage.");
            }
            if(!saveSession(QJsonDocument(login).toJson(QJsonDocument::Compact)))
                notice("Secure storage unavailable. Sign in again after closing the app.");
            return;
        }
    }
    void resumeLogin(){
        auto saved=QJsonDocument::fromJson(loadSession()).object();
        if(saved.isEmpty())return;
        auto token=text(saved,"token");
        sessionEnd=QDateTime::fromString(text(saved,"until"),Qt::ISODate);
        QFile license(":/terms.txt");if(!license.open(QFile::ReadOnly))return;
        if(saved["origin"]!=origin || !settings.contains("terms/"+hashOf(license.readAll())) ||
           !sessionEnd.isValid() || sessionEnd<=QDateTime::currentDateTimeUtc() ||
           !QRegularExpression("^[a-f0-9]{64}$").match(token).hasMatch()){
            saveSession({});return;
        }
        QNetworkCookie cookie("tm_session",token.toLatin1());
        cookie.setHttpOnly(true);cookie.setSecure(origin.startsWith("https://"));cookie.setPath("/");cookie.setExpirationDate(sessionEnd);
        if(!net.cookieJar()->setCookiesFromUrl({cookie},QUrl(origin+"/api/")))return;
        savedLogin=saved;rememberDevice=true;sync();
    }
    bool restoreOffline(){
        if(savedLogin.isEmpty() || !profile.isEmpty())return false;
        account={{"tenant",savedLogin["tenant"]},{"actor",savedLogin["actor"]}};
        profile=str("tenant")+"/"+str("actor");
        journalKey=QByteArray::fromHex(text(savedLogin,"key").toLatin1());
        auto snapshot=readRequest(cacheFile()).value("input").toObject();
        auto cached=snapshot.value("account").toObject();
        auto now=QDateTime::currentDateTimeUtc();
        auto savedAt=QDateTime::fromString(text(snapshot,"saved"),Qt::ISODate);
        offlineEnd=QDateTime::fromString(text(snapshot,"until"),Qt::ISODate);
        const auto limit=offlineLimit(savedAt,sessionEnd,text(cached,"expires"));
        if(limit.isValid()&&offlineEnd.isValid())offlineEnd=qMin(offlineEnd,limit);
        if(snapshot.isEmpty() || !validManifest(cached) || savedLogin["proof"]!=hashOf(QJsonDocument(snapshot).toJson(QJsonDocument::Compact)) ||
           cached["tenant"]!=account["tenant"] || cached["actor"]!=account["actor"] ||
           !limit.isValid() || !offlineEnd.isValid() || savedAt>now || offlineEnd<=now){
            signedOut("Connect to validate your workspace.");return true;
        }
        savedLogin={};disconnected=true;restoring=true;
        account=cached;data=snapshot["data"].toObject();readyPackages=snapshot["ready"].toArray();
        cachedBills=snapshot["cachedBills"].toArray();
        billsSynced=text(snapshot,"billsSynced");
        auto passes=snapshot["passes"].toObject();
        for(const auto &id:passes.keys())passLists[id]=passes[id].toArray();
        deadline.start(int(now.msecsTo(offlineEnd)));
        theme();installNext(0);return true;
    }
