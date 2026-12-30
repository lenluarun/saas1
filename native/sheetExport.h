    // Exports use a separate, cookie-free request with an explicit per-transfer consent.
    static bool exportDestination(const QString &url){
        static const QRegularExpression pattern(R"(^https://script\.google\.com/macros/s/[a-zA-Z0-9_-]{20,240}/exec\z)");
        return pattern.match(url).hasMatch();
    }
    static bool exportRedirect(const QUrl &url){
        return url.isValid()&&url.scheme()=="https"&&url.host()=="script.googleusercontent.com"&&
            url.port(-1)==-1&&url.userInfo().isEmpty()&&url.path()=="/macros/echo"&&!url.hasFragment();
    }
    static QNetworkRequest sheetRequest(QUrl url){
        QNetworkRequest request(url);
        request.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
        request.setAttribute(QNetworkRequest::CookieSaveControlAttribute,QNetworkRequest::Manual);
        request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
        request.setAttribute(QNetworkRequest::CacheLoadControlAttribute,QNetworkRequest::AlwaysNetwork);
        request.setAttribute(QNetworkRequest::CacheSaveControlAttribute,false);
        request.setTransferTimeout(25000);
        return request;
    }
    void readExport(QNetworkAccessManager *sender,QNetworkReply *reply,QString id,int count,bool follow){
        reply->setReadBufferSize(16385);
        connect(reply,&QNetworkReply::readyRead,reply,[reply]{if(reply->bytesAvailable()>16384)reply->abort();});
        connect(reply,&QNetworkReply::finished,this,[=]{
            reply->deleteLater();
            auto status=reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            auto redirect=reply->attribute(QNetworkRequest::RedirectionTargetAttribute).toUrl();
            if(follow&&(status==302||status==303)&&exportRedirect(redirect)){
                // Never forward the connector key, body, or app credentials on redirects.
                readExport(sender,sender->get(sheetRequest(redirect)),id,count,false);return;
            }
            auto answer=QJsonDocument::fromJson(reply->readAll()).object();
            bool success=status==200&&!reply->error()&&answer["ok"].toBool()&&answer["id"]==id&&answer["count"]==count;
            sender->deleteLater();busy(false);
            notice(success?"Exported "+QString::number(count)+" rows to a new private tab.":
                "Export could not be confirmed. Check the sheet before retrying.");
        });
    }
    void confirmSheet(QString kind,QList<QStringList> rows){
        if(!owner()||!screens().contains("google")||disconnected||profile.isEmpty())return;
        if(rows.size()<2||rows.size()>5001){notice("Choose a list with 1 to 5,000 records.");return;}
        auto *box=reset(true);
        label(box,"Export to Google Sheets","brand");
        label(box,kind+" · "+QString::number(rows.size()-1)+" records");
        label(box,rows.first().join(" · "),"muted");
        label(box,"This sends a readable copy directly to your private connector. Anyone with access to that sheet can read it. Use the export script on a dedicated spreadsheet.","muted");
        auto *url=field(box,"Export script URL");url->setMaxLength(350);
        auto *pass=secretField(box,"Private export key");
        auto *consent=new QCheckBox("I approve this one-time transfer");box->addWidget(consent);
        const auto identity=profile;
        button(box,"Send to Google Sheets",[=]{
            auto target=url->text().trimmed();
            if(profile!=identity||disconnected||!owner()||!screens().contains("google")||
               !screens().contains(kind=="Bills"?"bills":"inventory"))return;
            if(!consent->isChecked()||!exportDestination(target)||
               !QRegularExpression("^[0-9a-f]{64}\\z").match(pass->text()).hasMatch()){
                notice("Check the script URL, key and approval.");return;
            }
            const auto id=uuid();
            Arr values;
            for(const auto &row:rows)values.append(Arr::fromStringList(row));
            auto payload=QJsonDocument(Obj{{"id",id},{"kind",kind},{"edition",BM_EDITION},
                {"workspace",hashOf(str("tenant").toUtf8())},{"key",pass->text()},{"rows",values}}).toJson(QJsonDocument::Compact);
            pass->clear();consent->setChecked(false);
            if(payload.size()>2000000){notice("Export exceeds the two megabyte limit.");return;}
#ifdef BM_INTEGRATION_TEST
            QFile sample("test-sheet-request.json");
            if(sample.open(QIODevice::WriteOnly))sample.write(payload);
            notice("Simulated Google Sheets export.");return;
#else
            auto *sender=new QNetworkAccessManager(this);
            auto request=sheetRequest(QUrl(target));
            request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
            busy(true);notice("Exporting to your spreadsheet…");
            readExport(sender,sender->post(request,payload),id,int(rows.size()-1),true);
#endif
        },"primary");
        finishForm(box,"Back");
    }
