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
#elif defined(Q_OS_IOS)
bool saveIOSSession(const char *);
std::string loadIOSSession();
#endif

static bool saveSession(const QByteArray &data){
#if defined(BM_INTEGRATION_TEST)
    return true;
#elif defined(Q_OS_WIN)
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
#elif defined(Q_OS_IOS)
    return saveIOSSession(data.constData());
#else
    return false;
#endif
}
static QByteArray loadSession(){
#if defined(BM_INTEGRATION_TEST)
    return {};
#elif defined(Q_OS_WIN)
    return protectSession(QSettings().value("session/v1").toByteArray(),false);
#elif defined(Q_OS_ANDROID)
    auto context=QNativeInterface::QAndroidApplication::context();
    return QJniObject::callStaticObjectMethod("me/lenlu/bm/SessionVault","load",
        "(Landroid/content/Context;)Ljava/lang/String;",context.object()).toString().toUtf8();
#elif defined(Q_OS_IOS)
    return QByteArray::fromStdString(loadIOSSession());
#else
    return {};
#endif
}
