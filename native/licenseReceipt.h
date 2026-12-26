#pragma once
#include <QtCore>
#include <monocypher-ed25519.h>

namespace Ogd {
constexpr qint64 graceMs = 30LL * 3600000;
constexpr qint64 skewMs = 5 * 60000;
inline QByteArray publicKey() {
    // Raw Ed25519 key from the OGD desktop SPKI, shared by the desktop clients.
    return QByteArray::fromBase64("MCowBQYDK2VwAyEApbCgajpP3u2OlcmqvqBVu4hR6kXmlCKiey9PzgDJiqM=").right(32);
}
inline QString sha256(const QByteArray &data) {
    return QString::fromLatin1(QCryptographicHash::hash(data,QCryptographicHash::Sha256).toHex());
}
inline bool hexId(const QString &value) {
    static const QRegularExpression pattern("\\A[a-f0-9]{64}\\z");
    return pattern.match(value).hasMatch();
}
struct Receipt {
    QString status;
    qint64 checked=0, expires=0, deadline=0;
    bool allows(qint64 now) const {
        return (status=="active" || status=="grace") && now>=checked-skewMs && now<deadline;
    }
};

// The service signs the base64url text, including the original JSON field order.
// An empty nonce is permitted only for a previously verified, cached envelope.
inline Receipt verify(const QByteArray &envelope, const QString &platform, const QString &installation,
                      const QByteArray &credential, const QString &nonce, qint64 now,
                      const QByteArray &key=publicKey()) {
    if (envelope.size()>16384 || key.size()!=32 || !hexId(installation) ||
        !hexId(QString::fromLatin1(credential))) return {};
    const auto doc=QJsonDocument::fromJson(envelope).object();
    const auto payload=doc["payload"].toString().toLatin1();
    const auto flags=QByteArray::Base64UrlEncoding | QByteArray::AbortOnBase64DecodingErrors;
    const auto signature=QByteArray::fromBase64(doc["signature"].toString().toLatin1(),flags);
    auto bytes=[](const QByteArray &v){return reinterpret_cast<const uint8_t*>(v.constData());};
    if (payload.isEmpty() || signature.size()!=64 ||
        crypto_ed25519_check(bytes(signature),bytes(key),bytes(payload),size_t(payload.size()))!=0) return {};
    const auto data=QJsonDocument::fromJson(QByteArray::fromBase64(payload,flags)).object();
    Receipt result{data["status"].toString(),data["checkedAt"].toInteger(),data["expiresAt"].toInteger(),
                   data["graceUntil"].toInteger()};
    if (data["v"].toInteger()!=1 || data["app"]!="bm" || data["platform"]!=platform ||
        data["serial"].toString().isEmpty() || data["installation"]!=installation ||
        data["credential"]!=sha256(credential) || !hexId(data["nonce"].toString()) ||
        (!nonce.isEmpty() && (data["nonce"]!=nonce || result.checked<now-skewMs)) ||
        result.checked<=0 || result.checked>now+skewMs || result.expires<=0 ||
        result.deadline<=result.expires || result.deadline-result.expires!=graceMs ||
        (result.status=="active" && result.checked>=result.expires) ||
        (result.status=="grace" && (result.checked<result.expires || result.checked>=result.deadline)))
        return {};
    return result;
}
}
