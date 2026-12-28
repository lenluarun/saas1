#include <QtWidgets>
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
#ifdef BM_WINDOWS_WEB
#include "windowsWorkspace.h"

static bool acceptWorkspaceTerms() {
    QFile terms(":/terms.txt");
    if (!terms.open(QFile::ReadOnly)) return false;
    auto bytes = terms.readAll();
    const QString key = "web-terms/" + hashOf(bytes);
    QSettings settings;
    if (settings.contains(key)) return true;
    QDialog dialog;
    dialog.setWindowTitle("Lenlu BM workspace license");
    dialog.resize(550, 470);
    auto *layout = new QVBoxLayout(&dialog);
    auto *text = new QPlainTextEdit(QString::fromUtf8(bytes));
    text->setReadOnly(true);
    layout->addWidget(text);
    auto *note = new QLabel("This window signs in to bm.lenlu.me using your website account. "
                            "For private Sheets accounts and pending private transactions, open "
                            "Lenlu BM (Private Sheets) from Start. The two workspaces store data separately.");
    note->setWordWrap(true);
    layout->addWidget(note);
    auto *buttons = new QDialogButtonBox;
    buttons->addButton("Decline", QDialogButtonBox::RejectRole);
    buttons->addButton("Accept and continue", QDialogButtonBox::AcceptRole);
    QObject::connect(buttons, &QDialogButtonBox::accepted, &dialog, &QDialog::accept);
    QObject::connect(buttons, &QDialogButtonBox::rejected, &dialog, &QDialog::reject);
    layout->addWidget(buttons);
    if (dialog.exec() != QDialog::Accepted) return false;
    settings.setValue(key, QDateTime::currentDateTimeUtc().toString(Qt::ISODate));
    return true;
}
#endif

int main(int argc, char **argv) {
    QApplication app(argc,argv);
    app.setOrganizationName("Lenlu Groups");
    app.setApplicationName("Lenlu BM");
#ifdef BM_LOCAL_STAGE
    app.setApplicationName("Lenlu BM Local Test");
#endif
#ifdef BM_INTEGRATION_TEST
    app.setApplicationName("Lenlu BM UI test");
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
    if(app.arguments().contains("--verify-web")) {
#ifdef BM_WINDOWS_WEB
        return WindowsWorkspace::runtimeAvailable() ? 0 : 1;
#else
        return 1;
#endif
    }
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
#ifdef BM_WINDOWS_WEB
    if (!app.arguments().contains("--private-sheets")) {
        if (!acceptWorkspaceTerms()) return 1;
        const auto profile = QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation)
                             + "/Website";
        std::unique_ptr<QWidget> web;
        web.reset(WindowsWorkspace::create(QUrl(origin), profile,
            [&web]{ Ogd::desktop().activate(web.get()); },
            [&web]{ Ogd::desktop().checkUpdates(web.get()); }));
        Ogd::desktop().monitor(web.get());
        web->resize(QSize(1250,900).boundedTo(app.primaryScreen()->availableSize() - QSize(32,64)));
        web->show();
        return app.exec();
    }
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
