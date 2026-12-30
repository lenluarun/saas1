#pragma once
// Cover document and product image requests as well as JSON requests.
class WorkspaceNetwork final : public QNetworkAccessManager {
public:
#ifdef BM_DEVICE_ONLY
    static bool permits(const QString &path){
        static const QRegularExpression allowed(
            R"(^/(?:login|logout|security(?:/(?:enroll|verify|password|revoke))?|native/(?:ready|manifest|resume|auth/(?:forgot|reset)|(?:packages|resources)/[a-z]{1,24}))\z)");
        return allowed.match(path).hasMatch();
    }
    QNetworkReply *createRequest(Operation op,const QNetworkRequest &request,QIODevice *body=nullptr) override {
        const auto url=request.url().toString(QUrl::FullyEncoded);
        const auto prefix=origin+"/api";
        if(!url.startsWith(prefix) || !permits(url.mid(prefix.size())) ||
           request.rawHeader("X-BM-Edition")!="local" ||
           request.attribute(QNetworkRequest::RedirectPolicyAttribute).toInt()!=int(QNetworkRequest::ManualRedirectPolicy))
            return QNetworkAccessManager::createRequest(GetOperation,QNetworkRequest(QUrl("blocked:workspace")));
        return QNetworkAccessManager::createRequest(op,request,body);
    }
#endif
};
