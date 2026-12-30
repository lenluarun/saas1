    // XChaCha20-Poly1305. Only the authenticated operator's session holds
    // the key. Bind each encrypted record to its profile, operation and file.
    QByteArray journalKey;
    void forgetKey(){
        if(!journalKey.isEmpty())crypto_wipe(journalKey.data(),journalKey.size());
        journalKey.clear();
    }
    bool saveRequest(QString name,Obj request){
        if(journalKey.size()!=32 || profile.isEmpty())return false;
        auto bytes=QJsonDocument(request).toJson(QJsonDocument::Compact);
        if(bytes.size()>(name.startsWith("device-")?32:name==cacheFile()?12:1)*1024*1024)return false;
        QByteArray encoded("BM01");
        encoded.resize(44+bytes.size());
        quint32 nonce[6];QRandomGenerator::system()->fillRange(nonce);
        memcpy(encoded.data()+4,nonce,sizeof nonce);
        auto *buf=reinterpret_cast<uchar*>(encoded.data());
        auto aad=(profile+"/"+name).toUtf8();
        crypto_aead_lock(buf+44,buf+28,reinterpret_cast<const uchar*>(journalKey.constData()),buf+4,
            reinterpret_cast<const uchar*>(aad.constData()),aad.size(),
            reinterpret_cast<const uchar*>(bytes.constData()),bytes.size());
        crypto_wipe(bytes.data(),bytes.size());
        QSaveFile file(outbox().filePath(name));
        return outbox().mkpath(".") && file.open(QFile::WriteOnly) &&
            file.setPermissions(QFileDevice::ReadOwner|QFileDevice::WriteOwner) &&
            file.write(encoded)==encoded.size() && file.commit();
    }
    Obj readRequest(const QString &name) {
        QFile file(outbox().filePath(name));
        if(!file.open(QFile::ReadOnly)||file.size()>(name.startsWith("device-")?32:name==cacheFile()?12:1)*1024*1024+44)return {};
        const auto encoded=file.readAll();
        // Legacy migration atomically replaces this file. Windows requires the reader to close first.
        file.close();
        return decodeRequest(name,encoded);
    }
    Obj decodeRequest(const QString &name,const QByteArray &encoded){
        if(encoded.size()>(name.startsWith("device-")?32:name==cacheFile()?12:1)*1024*1024+44)return {};
        QByteArray bytes;
        bool legacy=name.endsWith(".json") && encoded.startsWith("{");
        if(legacy)bytes=encoded;
        else {
            if(!encoded.startsWith("BM01")||encoded.size()<=44||journalKey.size()!=32)return {};
            auto *buf=reinterpret_cast<const uchar*>(encoded.constData());
            auto aad=(profile+"/"+name).toUtf8();
            bytes.resize(encoded.size()-44);
            if(crypto_aead_unlock(reinterpret_cast<uchar*>(bytes.data()),buf+28,
                reinterpret_cast<const uchar*>(journalKey.constData()),buf+4,
                reinterpret_cast<const uchar*>(aad.constData()),aad.size(),buf+44,bytes.size()))return {};
        }
        auto body=QJsonDocument::fromJson(bytes).object();
        auto id=text(body,"id");
        if(body["tenant"]!=account["tenant"] || body["actor"]!=account["actor"] ||
           QUuid(id).isNull() || !body["input"].isObject() ||
           !QFileInfo(name).completeBaseName().endsWith("-"+id))return {};
        // Upgrade pre-encryption checkouts atomically in place.
        if(legacy && !saveRequest(name,body))return {};
        return body;
    }
