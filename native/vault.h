#pragma once
#ifdef Q_OS_WIN
#include <wincrypt.h>
static QByteArray protectSession(QByteArray bytes,bool save){
    if(bytes.isEmpty())return {};
    DATA_BLOB src{DWORD(bytes.size()),reinterpret_cast<BYTE*>(bytes.data())}, dst{};
    BOOL ok=save ? CryptProtectData(&src,L"Lenlu BM",nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&dst)
        : CryptUnprotectData(&src,nullptr,nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&dst);
    if(!ok)return {};
    QByteArray result(reinterpret_cast<char*>(dst.pbData),dst.cbData);
    SecureZeroMemory(dst.pbData,dst.cbData);LocalFree(dst.pbData);
    return result;
}
#elif defined(Q_OS_DARWIN)
bool saveIOSSession(const char *);
std::string loadIOSSession();
#endif

#if defined(Q_OS_LINUX) && defined(BM_OGD_DESKTOP)
// Use the desktop Secret Service, never store a business cookie in the
// installer directory. Systems without a keyring require a fresh sign-in.
static bool linuxSession(const QString &operation,QByteArray &bytes) {
    QProcess tool;
    QStringList args{operation};
    if(operation=="store") args<<"--label=Lenlu BM workspace session";
    args<<"application"<<BM_APP_ID<<"account"<<"staff";
    tool.start("/usr/bin/secret-tool",args);
    if(!tool.waitForStarted(1500))return false;
    if(operation=="store")tool.write(bytes.toBase64());
    tool.closeWriteChannel();
    if(!tool.waitForFinished(8000)||tool.exitStatus()!=QProcess::NormalExit||tool.exitCode()!=0)return false;
    if(operation=="lookup")bytes=QByteArray::fromBase64(tool.readAllStandardOutput().trimmed());
    return true;
}
#endif

#ifdef BM_INTEGRATION_TEST
static QByteArray testSession;
#endif
static bool saveSession(const QByteArray &data){
#if defined(BM_INTEGRATION_TEST) && !defined(Q_OS_WIN)
    testSession=data;
    return true;
#elif defined(Q_OS_WIN)
#ifdef BM_INTEGRATION_TEST
    if(!qEnvironmentVariableIsSet("BM_TEST_EDITION")){testSession=data;return true;}
#endif
    QSettings prefs;
    auto encrypted=protectSession(data,true);
    if(encrypted.isEmpty())prefs.remove("session/v1");
    else prefs.setValue("session/v1",encrypted);
    prefs.sync();
    return prefs.status()==QSettings::NoError && (data.isEmpty()||!encrypted.isEmpty());
#elif defined(Q_OS_ANDROID)
    auto context=QNativeInterface::QAndroidApplication::context();
    auto encoded=QJniObject::fromString(QString::fromUtf8(data));
    return QJniObject::callStaticMethod<jboolean>("me/lenlu/bm/SessionVault","save",
        "(Landroid/content/Context;Ljava/lang/String;)Z",context.object(),encoded.object<jstring>());
#elif defined(Q_OS_DARWIN)
    return saveIOSSession(data.constData());
#elif defined(Q_OS_LINUX) && defined(BM_OGD_DESKTOP)
    auto copy=data;
    return linuxSession(data.isEmpty()?"clear":"store",copy);
#else
    return false;
#endif
}
static QByteArray loadSession(){
#if defined(BM_INTEGRATION_TEST) && !defined(Q_OS_WIN)
    return testSession;
#elif defined(Q_OS_WIN)
#ifdef BM_INTEGRATION_TEST
    if(!qEnvironmentVariableIsSet("BM_TEST_EDITION"))return testSession;
#endif
    return protectSession(QSettings().value("session/v1").toByteArray(),false);
#elif defined(Q_OS_ANDROID)
    auto context=QNativeInterface::QAndroidApplication::context();
    return QJniObject::callStaticObjectMethod("me/lenlu/bm/SessionVault","load",
        "(Landroid/content/Context;)Ljava/lang/String;",context.object()).toString().toUtf8();
#elif defined(Q_OS_DARWIN)
    return QByteArray::fromStdString(loadIOSSession());
#elif defined(Q_OS_LINUX) && defined(BM_OGD_DESKTOP)
    QByteArray data;
    return linuxSession("lookup",data)?data:QByteArray();
#else
    return {};
#endif
}
