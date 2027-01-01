#include <QtWidgets>
#include "stockFiles.h"
#include "rowMenu.h"
#include <QtNetwork>
#include <QSvgRenderer>
#include <QPermissions>
#include <QCamera>
#include <QMediaCaptureSession>
#include <QMediaDevices>
#include <QVideoSink>
#include <QtConcurrentRun>
#if defined(Q_OS_ANDROID)
#include <QJniObject>
#include <QCoreApplication>
#elif defined(Q_OS_IOS)
void iosScanFeedback();
bool iosExportCopy(const char *path);
#endif
#include <ReadBarcode.h>
#include <MultiFormatWriter.h>
#include <BitMatrix.h>
#include <functional>
#include <monocypher.h>

using Obj = QJsonObject;
using Arr = QJsonArray;
using Callback = std::function<void(QJsonValue)>;
using Action = std::function<void()>;

#ifdef BM_INTEGRATION_TEST
const QString origin = "http://127.0.0.1:37127";
#elif defined(BM_LOCAL_STAGE)
const QString origin = "http://127.0.0.1:37128";
#else
const QString origin = "https://bm.lenlu.me";
#endif

QString hashOf(const QByteArray &bytes) {
    return QCryptographicHash::hash(bytes, QCryptographicHash::Sha256).toHex();
}

QString money(double paise) {
    return QString::fromUtf8("₹") + QLocale(QLocale::English,QLocale::India).toString(paise/100.0,'f',2);
}

QString uuid() {return QUuid::createUuid().toString(QUuid::WithoutBraces);}

QStringList strings(const QJsonValue &value) {
    QStringList out;
    for(auto v : value.toArray()) out << v.toString();
    return out;
}

#include "printer.h"
#include "vault.h"
#ifdef BM_OGD_DESKTOP
#include "ogdDesktop.h"
#endif
#include "workspace.h"

int main(int argc, char **argv) {
    QApplication app(argc,argv);
#ifdef BM_INTEGRATION_TEST
    // Catch even a single frame shown before a control is parented.
    class OrphanWatch final: public QObject {
        bool eventFilter(QObject *target,QEvent *event) override{
            if(event->type()==QEvent::Show){
                if(auto *w=qobject_cast<QWidget*>(target);w && w->isWindow() &&
                    w->windowType()==Qt::Window && !w->parentWidget() && w->objectName()!="window")
                    qFatal("Unexpected top-level workspace control: %s",w->metaObject()->className());
            }
            return false;
        }
    } orphanWatch;
    app.installEventFilter(&orphanWatch);
#endif
    app.setOrganizationName("Lenlu Groups");
    app.setApplicationName(BM_APP_NAME);
#ifdef BM_LOCAL_STAGE
    app.setApplicationName("Lenlu BM Local Test");
#endif
#ifdef BM_INTEGRATION_TEST
#ifdef BM_POST_LOGIN_TEST
    QTemporaryDir scratch;
    if(!scratch.isValid()||!QDir::setCurrent(scratch.path()))return 2;
    qputenv("BM_TEST_SAVE_SESSION","1");
#endif
    app.setApplicationName(BM_APP_NAME " UI test");
    QSettings::setDefaultFormat(QSettings::IniFormat);
    QSettings::setPath(QSettings::IniFormat,QSettings::UserScope,QDir::currentPath());
#endif
    app.setApplicationVersion(BM_VERSION);
    app.setStyle("Fusion");
    auto regular=QFontDatabase::addApplicationFont(":/DM-Sans.ttf");
    QFontDatabase::addApplicationFont(":/DM-Sans-Bold.ttf");
    app.setFont(QFont(QFontDatabase::applicationFontFamilies(regular).value(0,"DM Sans"),10));
    QFontDatabase::addApplicationFont(":/Barlow-800.ttf");
    QFontDatabase::addApplicationFont(":/Barlow-900.ttf");
    app.setWindowIcon(QIcon(":/icon-192.png"));
    if(app.arguments().contains("--verify-edition"))
        return app.arguments().last()==QStringLiteral(BM_EDITION)?0:1;
    const bool checkOgd=app.arguments().contains("--verify-ogd");
#ifndef BM_OGD_DESKTOP
    if(checkOgd)return 1;
#endif
    if(app.arguments().contains("--verify-install")||checkOgd){
        QFile logo(":/icons/store.svg");
        auto tls=QSslSocket::supportsSsl();
        if(regular<0||!logo.exists()||!tls)return 1;
        QTextStream(stdout)<<app.applicationVersion()<<Qt::endl;
        return 0;
    }
#ifdef BM_OGD_DESKTOP
    if (!Ogd::desktop().activate()) return 1;
#endif
    Workspace window;
#ifdef BM_OGD_DESKTOP
    Ogd::desktop().monitor(&window);
#endif
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
    window.showMaximized();
#else
    window.resize(1250,900);
    window.show();
#endif
    return app.exec();
}
