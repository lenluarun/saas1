#pragma once
#include "licenseReceipt.h"
#include <QtWidgets>
#include <QtNetwork>

namespace Ogd {
#if defined(Q_OS_WIN)
inline const QString platform="win";
#elif defined(Q_OS_MACOS) && defined(Q_PROCESSOR_ARM_64)
inline const QString platform="macarm";
#elif defined(Q_OS_MACOS)
inline const QString platform="macintel";
#else
inline const QString platform="linux";
#endif
inline QString folder() {
#ifdef Q_OS_WIN
    return qEnvironmentVariable("LOCALAPPDATA")+"/Lenlu Groups/OGD";
#else
    return QDir::homePath()+"/.lenlu/ogd";
#endif
}
inline QString path(const QString &kind) { return folder()+"/bm-"+QStringLiteral(BM_EDITION)+"-"+platform+"."+kind; }
inline QByteArray read(const QString &kind) {
    QFile file(path(kind));
    if (QFileInfo(file).isSymLink() || !file.open(QIODevice::ReadOnly)) return {};
    return file.read(16385);
}
inline QByteArray credential(const QString &kind) {
    const auto token=read(kind);
    return hexId(QString::fromLatin1(token)) ? token : QByteArray();
}
inline bool save(const QString &kind,const QByteArray &bytes) {
    if (!QDir().mkpath(folder()) || QFileInfo(folder()).isSymLink()) return false;
#ifndef Q_OS_WIN
    if (!QFile::setPermissions(folder(),QFile::ReadOwner|QFile::WriteOwner|QFile::ExeOwner)) return false;
#endif
    QSaveFile file(path(kind));
    return file.open(QIODevice::WriteOnly) &&
           file.setPermissions(QFile::ReadOwner|QFile::WriteOwner) &&
           file.write(bytes)==bytes.size() && file.commit();
}
inline QString randomId() {
    QByteArray data(32,Qt::Uninitialized);
    for (int i=0;i<32;i+=4) {
        const auto word=QRandomGenerator::system()->generate();
        memcpy(data.data()+i,&word,4);
    }
    return QString::fromLatin1(data.toHex());
}
inline QString installation() {
    // Generate once per OS profile, independent of any business or installer account.
    QSettings settings;
    auto salt=settings.value("ogd/device").toString();
    if (!hexId(salt)) {
        salt=randomId();
        settings.setValue("ogd/device",salt);
        settings.sync();
        if (settings.status()!=QSettings::NoError) return {};
    }
    return sha256(salt.toLatin1()+QSysInfo::machineUniqueId());
}
inline QNetworkRequest request(const QString &action,const QByteArray &key={}) {
    QNetworkRequest req(QUrl("https://ogd.lenlu.me/api/install/bm/"+platform+"/"+action));
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    req.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
    req.setAttribute(QNetworkRequest::CookieSaveControlAttribute,QNetworkRequest::Manual);
    req.setAttribute(QNetworkRequest::CacheLoadControlAttribute,QNetworkRequest::AlwaysNetwork);
    req.setRawHeader("User-Agent","LenluBM/" BM_VERSION);
    if (!key.isEmpty()) req.setRawHeader("Authorization","Bearer "+key);
    req.setTransferTimeout(15000);
    return req;
}
inline QByteArray form(const QMap<QString,QString> &values) {
    QByteArray body;
    for(auto it=values.begin();it!=values.end();++it) {
        if (!body.isEmpty()) body+='&';
        body+=QUrl::toPercentEncoding(it.key())+'='+QUrl::toPercentEncoding(it.value());
    }
    return body;
}
struct Answer { int status; QByteArray bytes; };
using Completion=std::function<void(Answer)>;

class Desktop : public QObject {
    QNetworkAccessManager network;
    QTimer timer;
    const QString device=installation();
    Receipt current;
    qint64 nextCheck=0, lastTime=0;
    bool busy=false, updating=false, monitoring=false, locked=false;
    QString message;
    void send(const QString &action,const QByteArray &key,const QMap<QString,QString> &values,Completion done) {
        auto req=request(action,key);
        req.setHeader(QNetworkRequest::ContentTypeHeader,"application/x-www-form-urlencoded");
        auto *reply=network.post(req,form(values));
        connect(reply,&QNetworkReply::readyRead,reply,[reply]{
            if(reply->bytesAvailable()>16384) reply->abort();
        });
        QTimer::singleShot(20000,reply,[reply]{if (!reply->isFinished()) reply->abort();});
        connect(reply,&QNetworkReply::finished,this,[reply,done]{
            reply->deleteLater();
            const int status=reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            done({status,reply->error()==QNetworkReply::NoError ? reply->read(16385) : QByteArray()});
        });
    }
    void validate(std::function<void(bool)> done) {
        const auto key=credential("license");
        if (key.isEmpty() || device.isEmpty()) {
            message="Link this computer to your OGD installer account before opening a business.";
            done(false); return;
        }
        const auto nonce=randomId();
        busy=true;
        send("license",key,{{"installation",device},{"nonce",nonce}},[=](Answer answer){
            busy=false;
            auto now=QDateTime::currentMSecsSinceEpoch();
            const bool outage=answer.status==0 || answer.status==408 || answer.status==429 || answer.status>=500;
            const auto data=outage ? read("receipt") : answer.bytes;
            Receipt receipt;
            if (outage || answer.status==200)
                receipt=verify(data,platform,device,key,outage?QString():nonce,now);
            QSettings settings;
            const auto high=settings.value("ogd/lastSeen").toLongLong();
            if (!receipt.allows(now) || (outage && now+skewMs<high)) {
                if (!outage) QFile::remove(path("receipt"));
                message=outage ? "Connect to the internet to verify this computer. Check the system date and time." :
                    receipt.status=="expired" ? "Your desktop license has expired. Enter a renewal key." :
                    receipt.status=="revoked" ? "OGD has revoked this license. Contact ogd@lenlu.me." :
                    "OGD could not verify this license. Check the clock or link this computer again.";
                done(false); return;
            }
            if (!outage && !save("receipt",data)) QFile::remove(path("receipt"));
            current=receipt;
            lastTime=now;
            settings.setValue("ogd/lastSeen",now);
            nextCheck=now+(outage ? 60000 : 15*60000);
            message=(outage ? "Offline. " : QString()) + (now>=receipt.expires ? "In grace. " : QString())+
                "Desktop license expires "+QDateTime::fromMSecsSinceEpoch(receipt.expires).toString(Qt::TextDate)+
                ". Grace ends "+QDateTime::fromMSecsSinceEpoch(receipt.deadline).toString(Qt::TextDate)+".";
            done(true);
        });
    }
    void stop() {
        if (locked) return;
        locked=true;
        timer.stop();
        for (auto *window:QApplication::topLevelWidgets()) window->hide();
        QMessageBox::warning(nullptr,"Lenlu BM desktop license",message+"\nReopen Lenlu BM to reconnect or renew.");
        QCoreApplication::exit(1);
    }
    void poll() {
        if (!monitoring || locked) return;
        auto now=QDateTime::currentMSecsSinceEpoch();
        if (!current.allows(now) || now+skewMs<lastTime) {
            message="The saved license needs a new online check.";
            stop(); return;
        }
        if (now>=lastTime+60000) {
            lastTime=now;
            QSettings().setValue("ogd/lastSeen",now);
        }
        if (now>=nextCheck && !busy) validate([this](bool ok){if(!ok) stop();});
    }
public:
    bool activate(QWidget *parent=nullptr) {
        if (busy) return false;
        QDialog dialog(parent);
        dialog.setWindowTitle("Lenlu BM  /  Desktop license");
        dialog.setMinimumWidth(410);
        auto *layout=new QVBoxLayout(&dialog);
        auto *status=new QLabel(message);
        status->setTextFormat(Qt::PlainText);
        status->setWordWrap(true);
        layout->addWidget(status);
        auto *hint=new QLabel("Use your OGD installer account here. Your business sign-in and permissions are separate.");
        hint->setWordWrap(true);
        layout->addWidget(hint);
        auto *tabs=new QTabWidget;
        layout->addWidget(tabs);
        auto *link=new QWidget;
        auto *fields=new QFormLayout(link);
        auto *name=new QLineEdit;
        auto *password=new QLineEdit;
        password->setEchoMode(QLineEdit::Password);
        auto *updates=new QCheckBox("Link updates on this computer");
        updates->setChecked(true);
        fields->addRow("Username or email",name);
        fields->addRow("OGD password",password);
        fields->addRow(updates);
        auto *accept=new QCheckBox("I accept the OGD terms. The initial term is 10 days.");
        auto *terms=new QLabel("<a href='https://ogd.lenlu.me/bm'>Read terms, register or reset a password</a>");
        terms->setOpenExternalLinks(true);
        fields->addRow(terms);
        fields->addRow(accept);
        auto *login=new QPushButton("Link license");
        fields->addRow(login);
        tabs->addTab(link,"Installer account");
        auto *renew=new QWidget;
        auto *renewFields=new QVBoxLayout(renew);
        auto *code=new QLineEdit;
        code->setEchoMode(QLineEdit::Password);
        code->setPlaceholderText("OGD renewal or reconnect key");
        auto *apply=new QPushButton("Verify && renew");
        renewFields->addWidget(code);renewFields->addWidget(apply);
        tabs->addTab(renew,"Renewal key");
        auto *retry=new QPushButton("Check linked license");
        layout->addWidget(retry);
        auto *cancel=new QPushButton(parent?"Close":"Exit");
        layout->addWidget(cancel);
        connect(cancel,&QPushButton::clicked,&dialog,&QDialog::reject);
        QPointer<QDialog> alive(&dialog);
        auto waiting=[=](bool state){
            if (!alive) return;
            tabs->setEnabled(!state);
            retry->setEnabled(!state);
            status->setText(state?"Checking with OGD…":message);
        };
        auto check=[=]{
            if (!alive || busy) return;
            waiting(true);
            validate([=](bool ok){
                if (!alive) return;
                waiting(false);
                if (ok) alive->accept();
                else if (monitoring) { alive->reject(); stop(); }
            });
        };
        auto linked=[=](Answer answer,bool update){
            busy=false;
            if (!alive) return;
            if (answer.status!=200 || !hexId(QString::fromLatin1(answer.bytes))) {
                if (answer.status==429) message="Too many OGD requests. Wait a minute before retrying.";
                else if (!answer.status || answer.status>=500)
                    message="The OGD activation service is unavailable. Check your connection and try again later.";
                else if (answer.status==403)
                    message="OGD blocked activation. Check installer account access or contact ogd@lenlu.me.";
                else message="Check your verified OGD installer account or renewal key. Sign in to your business after activation.";
            } else if (!save("license",answer.bytes) || (update && !save("key",answer.bytes))) {
                message="Could not save the device link in your user profile. Retry with the same account or key.";
            } else {
                QFile::remove(path("receipt"));
                check();return;
            }
            waiting(false);
        };
        connect(login,&QPushButton::clicked,&dialog,[=]{
            if (!accept->isChecked() || name->text().trimmed().isEmpty() || password->text().isEmpty()) {
                status->setText("Enter your installer account and accept the terms to link.");return;
            }
            waiting(true);busy=true;
            bool update=updates->isChecked();
            send("request",{},{{"action","password"},{"license","1"},{"username",name->text().trimmed()},
                 {"password",password->text()}},[=](Answer grant){
                if (!alive || grant.status!=200 || !hexId(QString::fromLatin1(grant.bytes))) {
                    linked({grant.status,{}},false);return;
                }
                send("enroll",grant.bytes,{{"license","1"},{"updates",update?"1":"0"}},
                     [=](Answer key){linked(key,update);});
            });
            password->clear();
        });
        connect(apply,&QPushButton::clicked,&dialog,[=]{
            const QString value=code->text().trimmed().toUpper();
            if (!QRegularExpression("^OGD-(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$").match(value).hasMatch()) {
                status->setText("Enter the complete OGD renewal key.");return;
            }
            waiting(true);busy=true;
            send("renew",{},{{"installation",device},{"code",value}},[=](Answer key){linked(key,false);});
            code->clear();
        });
        connect(retry,&QPushButton::clicked,&dialog,check);
        if (!parent) QTimer::singleShot(0,&dialog,check);
        return dialog.exec()==QDialog::Accepted;
    }
    void monitor(QWidget *window) {
        monitoring=true;
        connect(&timer,&QTimer::timeout,this,[this]{poll();});
        timer.start(5000);
        connect(qApp,&QGuiApplication::applicationStateChanged,this,[this](Qt::ApplicationState state){
            if (state==Qt::ApplicationActive) {nextCheck=0;poll();}
        });
        QTimer::singleShot(1500,window,[this,window]{checkUpdates(window,qApp->arguments().contains("--check-updates"));});
    }
    void checkUpdates(QWidget *parent,bool manual=true);
};
inline Desktop &desktop() {
    static auto *instance=new Desktop;
    return *instance;
}
}
#include "ogdUpdates.h"
