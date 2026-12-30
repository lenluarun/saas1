#pragma once
namespace Ogd {
struct Package {
    QString version, hash;
    qint64 size=0;
};
inline Package package(const QByteArray &bytes) {
    const auto json=QJsonDocument::fromJson(bytes).object();
    Package p{json["version"].toString(),json["sha256"].toString(),json["size"].toInteger()};
    if (bytes.size()>8192 || json["edition"]!=BM_EDITION || json["product"]!="Lenlu BM" || json["platform"]!=platform || !hexId(p.hash) ||
        (json.contains("channel") && json["channel"]!="stable") ||
        (json.contains("draft") && json["draft"]!=false) ||
        (json.contains("prerelease") && json["prerelease"]!=false) ||
        p.size<=0 || p.size>2147483648LL ||
        !QRegularExpression("^[1-9][0-9]{0,7}[.][0-9][.][0-9]$").match(p.version).hasMatch() ||
        QVersionNumber::fromString(p.version)<QVersionNumber(1,0,5)) return {};
    return p;
}
// Only a confirmed offer can initiate a download. Background checks stay
// quiet when there is no newer verified release.
template<class Inform,class Confirm>
inline bool offerUpdate(const Package &p,const QString &installed,bool manual,Inform inform,Confirm confirm){
    const QString current="Installed version: "+installed+". ";
    if(!p.size){
        if(manual)inform(current+"No verified update information. Check your update link and connection.");
        return false;
    }
    if(QVersionNumber::fromString(p.version)<=QVersionNumber::fromString(installed)){
        if(manual)inform("Lenlu BM "+installed+" is up to date.");
        return false;
    }
    return confirm(current+"Download Lenlu BM "+p.version+" ("+
        QLocale().formattedDataSize(p.size)+") for installation through OGD?");
}
// Cache only complete, verified downloads. The shared installer repeats these
// checks and performs the platform's publisher and installation checks.
class Download : public QObject {
    Package release;
    QSaveFile file;
    QCryptographicHash digest{QCryptographicHash::Sha256};
    qint64 received=0;
public:
    Download(const Package &p,const QString &dest,QObject *parent):QObject(parent),release(p),file(dest){}
    bool open() { return file.open(QIODevice::WriteOnly); }
    bool append(const QByteArray &bytes) {
        if (bytes.size()>release.size-received || file.write(bytes)!=bytes.size()) return false;
        digest.addData(bytes);
        received+=bytes.size();
        return true;
    }
    bool commit() {
        return received==release.size && digest.result().toHex()==release.hash.toLatin1() && file.commit();
    }
};
inline void Desktop::checkUpdates(QWidget *parent,bool manual) {
    if (updating || locked) return;
    const auto key=credential("key");
    if (key.isEmpty()) {
        if (manual) QMessageBox::information(parent,"App updates","Link updates in Desktop license to check for new versions.");
        return;
    }
    updating=true;
    auto *latest=network.get(request("latest",key));
    connect(latest,&QNetworkReply::readyRead,latest,[latest]{if(latest->bytesAvailable()>8192) latest->abort();});
    connect(latest,&QNetworkReply::finished,parent,[=]{
        latest->deleteLater();
        updating=false;
        if (locked) return;
        Package p;
        if(!latest->error() && latest->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()==200)
            p=package(latest->read(8193));
        if(!offerUpdate(p,BM_VERSION,manual,
            [=](QString msg){QMessageBox::information(parent,"App updates",msg);},
            [=](QString msg){return QMessageBox::question(parent,"App updates",msg,
                QMessageBox::Yes|QMessageBox::No,QMessageBox::No)==QMessageBox::Yes;}) || locked)return;
        const QString cache=folder()+"/packages";
        QString name="bm-"+QStringLiteral(BM_EDITION)+"-"+platform+"-"+p.version;
#ifdef Q_OS_WIN
        name+=".exe";
#endif
        auto *download=new Download(p,cache+"/"+name,parent);
        if (!QDir().mkpath(cache) || QFileInfo(cache).isSymLink() || !download->open()) {
            download->deleteLater();
            QMessageBox::warning(parent,"App updates","Could not open the OGD package cache.");return;
        }
        updating=true;
        auto *progress=new QProgressDialog("Downloading Lenlu BM "+p.version,"Cancel",0,100,parent);
        progress->setAutoClose(false);
        progress->setAutoReset(false);
        progress->setValue(0);
        auto *reply=network.get(request("update/"+p.version,key));
        reply->setReadBufferSize(262144);
        connect(progress,&QProgressDialog::canceled,reply,&QNetworkReply::abort);
        connect(reply,&QNetworkReply::downloadProgress,progress,[=](qint64 count,qint64){
            progress->setValue(int(qMin(count,p.size)*100/p.size));
        });
        connect(reply,&QNetworkReply::readyRead,download,[=]{
            if (!download->append(reply->readAll())) reply->abort();
        });
        connect(reply,&QNetworkReply::finished,parent,[=]{
            updating=false;
            reply->deleteLater();download->deleteLater();progress->deleteLater();
            progress->hide();
            if (progress->wasCanceled() || locked) return;
            if (reply->error() || reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=200 ||
                !download->append(reply->readAll()) || !download->commit()) {
                QMessageBox::warning(parent,"App updates","The download failed verification. Run the update check again.");return;
            }
            if (QMessageBox::question(parent,"Update ready","Lenlu BM "+p.version+" is verified. Close BM and choose Install + activate in OGD to reuse this download. Open installer instructions?")==QMessageBox::Yes)
                QDesktopServices::openUrl(QUrl("https://ogd.lenlu.me/bm"));
        });
    });
}
}
