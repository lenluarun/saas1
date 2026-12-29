#pragma once
inline void checkPreview(QWidget *parent){
    auto *manager=new QNetworkAccessManager(parent);
    QNetworkRequest request{QUrl("https://api.github.com/repos/lenluarun/saas1/releases?per_page=10")};
    request.setTransferTimeout(10000);
    request.setRawHeader("User-Agent","LenluBM/" BM_VERSION);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    auto *reply=manager->get(request);
    QObject::connect(reply,&QNetworkReply::finished,parent,[=]{
        manager->deleteLater();
        auto releases=QJsonDocument::fromJson(reply->readAll()).array();
        QVersionNumber latest;
        for(QJsonValue release:releases){
            auto tag=release["tag_name"].toString();
            if(release["draft"].toBool()||!QRegularExpression(R"(^v[1-9][0-9]*[.][0-9][.][0-9]$)").match(tag).hasMatch())continue;
            auto version=QVersionNumber::fromString(tag.mid(1));
            if(version>latest)latest=version;
        }
        if(reply->error()||latest.isNull()){
            QMessageBox::information(parent,"App updates","Could not check the release list. Try again later.");return;
        }
        if(latest<=QVersionNumber::fromString(BM_VERSION)){
            QMessageBox::information(parent,"App updates","Lenlu BM " BM_VERSION " is up to date.");return;
        }
        if(QMessageBox::question(parent,"App updates","Lenlu BM "+latest.toString()+" is available. Open the download page?")==QMessageBox::Yes)
            QDesktopServices::openUrl(QUrl("https://github.com/lenluarun/saas1/releases/tag/v"+latest.toString()));
    });
}
// Only the installed Windows copy has a versioned launcher and an update helper.
// Mobile application binaries remain under their platform's package manager.
inline void checkUpdates(QWidget *parent, const QString &base) {
    auto *manager=new QNetworkAccessManager(parent);
    QNetworkRequest req{QUrl(base+"/native/releases.json")};
    req.setTransferTimeout(10000);
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    auto *reply=manager->get(req);
    QObject::connect(reply,&QNetworkReply::finished,parent,[=]{
        manager->deleteLater();
        if(reply->error() || reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=200)return;
        auto release=QJsonDocument::fromJson(reply->readAll()).object();
#if defined(Q_OS_WIN)
        auto current=release["windows"].toObject();
#elif defined(Q_OS_ANDROID)
        auto current=release.value(BM_EDITION)["android"].toObject();
#elif defined(Q_OS_IOS)
        auto current=release.value(BM_EDITION)["ios"].toObject();
#else
        Obj current;
#endif
        auto version=current["version"].toString();
        if(!QRegularExpression(R"(^[0-9]+\.[0-9]+\.[0-9]+$)").match(version).hasMatch() ||
           QVersionNumber::fromString(version)<=QVersionNumber::fromString(BM_VERSION))return;
#ifdef Q_OS_WIN
        auto helper=QCoreApplication::applicationDirPath()+"/Update.ps1";
        if(!QFileInfo::exists(helper))return;
        QProcess worker;
        worker.setProgram(qEnvironmentVariable("SystemRoot")+"/System32/WindowsPowerShell/v1.0/powershell.exe");
        worker.setArguments({"-NoProfile","-NonInteractive","-ExecutionPolicy","AllSigned","-WindowStyle","Hidden","-File",QDir::toNativeSeparators(helper),
             "-Current",BM_VERSION,"-WaitFor",QString::number(QCoreApplication::applicationPid())});
        worker.setCreateProcessArgumentsModifier([](QProcess::CreateProcessArguments *args){args->flags |= 0x08000000;});
        worker.startDetached();
#else
        QUrl store;
#ifdef Q_OS_ANDROID
        store=QUrl("https://play.google.com/store/apps/details?id=" BM_APP_ID);
#elif defined(Q_OS_IOS)
        QString id=current["appId"].toString();
        if(QRegularExpression("^[0-9]{6,12}$").match(id).hasMatch())store=QUrl("https://apps.apple.com/app/id"+id);
#endif
        if(store.isEmpty())return;
        auto *button=new QPushButton("Update Lenlu BM to "+version,parent);
        QObject::connect(button,&QPushButton::clicked,parent,[=]{QDesktopServices::openUrl(store);});
        parent->layout()->addWidget(button);
#endif
    });
}
