#include "ogdDesktop.h"
#include <cstdio>

#define CHECK(x) do { if (!(x)) { fprintf(stderr,"Failed at line %d: %s\n",__LINE__,#x); return 1; } } while(false)
int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    using namespace Ogd;
    QFile input;
    CHECK(input.open(stdin,QIODevice::ReadOnly));
    const auto fixture=QJsonDocument::fromJson(input.readAll()).object();
    const auto key=QByteArray::fromBase64(fixture["key"].toString().toLatin1());
    const auto now=fixture["now"].toInteger();
    const auto installationId=QString(64,'a'), nonce=QString(64,'b');
    const auto credentialBytes=QByteArray(64,'c');
    auto signedBytes=[&](QString name){return QJsonDocument(fixture[name].toObject()).toJson(QJsonDocument::Compact);};
    const auto data=signedBytes("active");
    auto receipt=verify(data,"linux",installationId,credentialBytes,nonce,now,key);
    CHECK(receipt.allows(now));
    CHECK(receipt.allows(receipt.expires));
    CHECK(receipt.allows(receipt.deadline-1));
    CHECK(!receipt.allows(receipt.deadline));
    CHECK(!receipt.allows(receipt.checked-skewMs-1));
    CHECK(verify(data,"linux",installationId,credentialBytes,{},now+3600000,key).allows(now+3600000));
    CHECK(!verify(data,"linux",installationId,credentialBytes,nonce,now+3600000,key).allows(now));
    CHECK(!verify(data,"win",installationId,credentialBytes,nonce,now,key).allows(now));
    CHECK(!verify(data,"linux",nonce,credentialBytes,nonce,now,key).allows(now));
    CHECK(!verify(data,"linux",installationId,nonce.toLatin1(),nonce,now,key).allows(now));
    CHECK(!verify(data,"linux",installationId,credentialBytes,installationId,now,key).allows(now));
    CHECK(!verify(data,"linux",installationId,credentialBytes,nonce,now).allows(now));
    for(auto name:{"revoked","expired","replaced","wrongProduct","longGrace","tampered"})
        CHECK(!verify(signedBytes(name),"linux",installationId,credentialBytes,nonce,now,key).allows(now));
    CHECK(verify(signedBytes("grace"),"linux",installationId,credentialBytes,nonce,now,key).allows(now));
    const auto spki=QByteArray::fromHex("302a300506032b6570032100")+publicKey();
    CHECK(sha256(spki)=="d2a06eec205b434a089a634333c7c1005bdb432a35c40f294a55c4ac09a238fd");

    QTemporaryDir dir;
    const auto dest=dir.filePath("package");
    const auto bytes=QByteArray("verified package");
    QJsonObject meta{{"edition",BM_EDITION},{"product","Lenlu BM"},{"platform",platform},{"version","1.0.5"},
                     {"size",bytes.size()},{"sha256",sha256(bytes)}};
    auto parse=[&]{return package(QJsonDocument(meta).toJson());};
    auto p=parse();
    CHECK(p.size==bytes.size());
    meta["edition"]="other";CHECK(!parse().size);meta["edition"]=BM_EDITION;
    meta["platform"]="other";
    CHECK(!parse().size);
    meta["platform"]=platform;
    meta["version"]="1.0.4";
    CHECK(!parse().size);
    {
        Download good(p,dest,nullptr);
        CHECK(good.open() && good.append(bytes.left(3)) && good.append(bytes.mid(3)) && good.commit());
    }
    for (auto bad:{bytes.left(3),QByteArray(bytes.size(),'x'),bytes+"extra"}) {
        Download damaged(p,dest,nullptr);
        CHECK(damaged.open());
        CHECK(!(damaged.append(bad) && damaged.commit()));
    }
    QFile file(dest);
    CHECK(file.open(QIODevice::ReadOnly) && file.readAll()==bytes);
    puts("Passed desktop receipt binding, grace, revocation, update metadata and atomic download checks");
}
