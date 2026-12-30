#include "stockFiles.h"
#include <QtCore/private/qzipreader_p.h>
#include <QtCore/private/qzipwriter_p.h>
#include <cmath>

namespace StockFiles {
using Table=QList<QVariantList>;
static const QStringList keys={"name","sku","barcode","price","stock","regular","category","tax","unit","reorder","symbology","hsn"};
static const QSet<QString> numbers={"price","stock","regular","tax","reorder"};
bool validCode(const QString &value,const QString &type){
    if(type=="code128")return !value.isEmpty()&&value.size()<=128;
    if((type!="ean13"&&type!="upca")||value.size()!=(type=="ean13"?13:12))return false;
    int total=0;for(int i=0;i<value.size();++i){
        auto digit=value.at(value.size()-i-1).unicode();
        if(digit<'0'||digit>'9')return false;
        total+=(digit-'0')*(i%2?3:1);
    }
    return !(total%10);
}
QByteArray archive(const QMap<QString,QByteArray> &files){
    QByteArray result;QBuffer buffer(&result);
    if(!buffer.open(QIODevice::WriteOnly))return {};
    QZipWriter zip(&buffer);
    for(auto it=files.cbegin();it!=files.cend();++it){
        if(it.value().isEmpty())return {};
        zip.addFile(it.key(),it.value());
        if(zip.status()!=QZipWriter::NoError)return {};
    }
    zip.close();
    return zip.status()==QZipWriter::NoError?result:QByteArray();
}
static QByteArray workbook(const Table &rows){
    QMap<QString,QByteArray> files;
    files["[Content_Types].xml"]=R"(<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>)";
    files["_rels/.rels"]=R"(<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>)";
    files["xl/workbook.xml"]=R"(<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Inventory" sheetId="1" r:id="rId1"/></sheets></workbook>)";
    files["xl/_rels/workbook.xml.rels"]=R"(<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>)";
    QByteArray xml; QXmlStreamWriter writer(&xml);
    writer.writeStartDocument();writer.writeStartElement("worksheet");
    writer.writeDefaultNamespace("http://schemas.openxmlformats.org/spreadsheetml/2006/main");
    writer.writeStartElement("sheetData");int r=0;
    for(const auto &row:rows){
        writer.writeStartElement("row");writer.writeAttribute("r",QString::number(++r));int column=0;
        for(const auto &v:row){
            writer.writeStartElement("c");
            writer.writeAttribute("r",QString(QChar('A'+column++))+QString::number(r));
            if(v.typeId()==QMetaType::QString){
                writer.writeAttribute("t","inlineStr");writer.writeStartElement("is");
                writer.writeTextElement("t",v.toString());writer.writeEndElement();
            }else writer.writeTextElement("v",v.toString());
            writer.writeEndElement();
        }
        writer.writeEndElement();
    }
    writer.writeEndElement();writer.writeEndElement();writer.writeEndDocument();
    if(writer.hasError())return {};
    files["xl/worksheets/sheet1.xml"]=xml;return archive(files);
}
QByteArray encode(const QJsonArray &products,QString format){
    Table rows; QVariantList names;for(const auto &k:keys)names<<k;rows<<names;
    QJsonArray objects;
    for(QJsonValue p:products){
        QJsonObject obj;QVariantList row;
        for(const auto &key:keys){
            QJsonValue v=p[key];
            if(key=="symbology"&&v.toString().isEmpty())v="code128";
            if(key=="unit"&&v.toString().isEmpty())v="ea";
            if(key=="regular"&&!v.isDouble())v=p["price"];
            if(key=="price"||key=="tax"||key=="regular")v=v.toDouble()/100.;
            if(!v.isDouble()&&!v.isString())v=numbers.contains(key)?QJsonValue(0):QJsonValue("");
            obj[key]=v;row<<v.toVariant();
        }
        rows<<row;objects.append(obj);
    }
    if(format=="json")return QJsonDocument(objects).toJson();
    if(format=="xlsx")return workbook(rows);
    if(format!="csv")return {};
    static const QRegularExpression unsafe(R"(^[\s\p{Z}\p{Cf}\p{Cc}]*[=+@＝＋＠－-])");
    QByteArray result;
    for(const auto &row:rows){
        QStringList values;
        for(const auto &cell:row){
            auto s=cell.toString();
            if(unsafe.match(s).hasMatch())s.prepend("'");
            values<<("\""+s.replace("\"","\"\"")+"\"");
        }
        result+=values.join(",").toUtf8()+"\r\n";
    }
    return result;
}
static Table csv(QString s){
    Table result;QVariantList row;QString field;bool quoted=false,endQuote=false;
    if(s.startsWith(QChar(0xfeff)))s.remove(0,1);
    if(s.contains(QChar::ReplacementCharacter))return {};
    s+='\n';
    for(int i=0;i<s.size();++i){
        auto c=s[i];
        if(quoted){
            if(c!='"')field+=c;
            else if(s[i+1]=='"'){field+='"';++i;}
            else {quoted=false;endQuote=true;}
        }else if(c==','||c=='\r'||c=='\n'){
            row<<field;field.clear();endQuote=false;
            if(row.size()>64)return {};
            if(c!=','){
                if(row.size()>1||!row.first().toString().trimmed().isEmpty())result<<row;
                row.clear();if(result.size()>501)return {};
            }
        }else if(endQuote)return {};
        else if(c=='"'){if(!field.isEmpty())return {};quoted=true;}
        else field+=c;
    }
    return quoted?Table{}:result;
}
static Table readWorkbook(QByteArray bytes){
    QBuffer buffer(&bytes);buffer.open(QIODevice::ReadOnly);
    QZipReader zip(&buffer);
    const auto files=zip.fileInfoList();
    if(files.size()>512)return {};
    QSet<QString> names;qint64 total=0;
    for(auto &f:files){
        if(f.isSymLink||f.size<0||f.size>8000000||names.contains(f.filePath)||(total+=f.size)>16000000)return {};
        names.insert(f.filePath);
    }
    QStringList strings;
    if(names.contains("xl/sharedStrings.xml")){
        QXmlStreamReader in(zip.fileData("xl/sharedStrings.xml"));
        while(!in.atEnd()){
            if(in.readNext()==QXmlStreamReader::DTD)return {};
            if(!in.isStartElement())continue;
            if(in.name()==u"si"){if(strings.size()>33000)return {};strings<<"";}
            if(in.name()==u"t"&&!strings.isEmpty())strings.last()+=in.readElementText();
        }
        if(in.hasError())return {};
    }
    if(!names.contains("xl/worksheets/sheet1.xml"))return {};
    QXmlStreamReader in(zip.fileData("xl/worksheets/sheet1.xml"));
    Table rows;QVariantList row;QString kind,value;int column=0;bool cell=false;
    while(!in.atEnd()){
        if(in.readNext()==QXmlStreamReader::DTD)return {};
        if(in.isStartElement()){
            if(in.name()==u"row")row.clear();
            if(in.name()==u"f")return {};
            if(in.name()==u"c"){
                if(cell)return {};
                kind=in.attributes().value("t").toString();value.clear();cell=true;
                auto ref=in.attributes().value("r").toString();column=0;
                for(auto c:ref){if(c<'A'||c>'Z')break;column=column*26+c.unicode()-'A'+1;if(column>64)return {};}
                if(!column)column=row.size()+1;
                if(column<=row.size()||column>64)return {};
            }
            if(cell&&(in.name()==u"v"||in.name()==u"t"))value+=in.readElementText();
        }else if(in.isEndElement()){
            if(in.name()==u"c"){
                cell=false;while(row.size()<column-1)row<<QVariant();
                bool ok=false;
                if(value.isEmpty())row<<QVariant();
                else if(kind=="s"){int idx=value.toInt(&ok);if(!ok||idx<0||idx>=strings.size())return {};row<<strings[idx];}
                else if(kind=="inlineStr"||kind=="str")row<<value;
                else if(kind.isEmpty()||kind=="n"){auto n=value.toDouble(&ok);if(!ok||!std::isfinite(n))return {};row<<n;}
                else return {};
            }
            if(in.name()==u"row"&&!row.isEmpty()){rows<<row;if(rows.size()>501)return {};}
        }
    }
    return in.hasError()||zip.status()!=QZipReader::NoError?Table{}:rows;
}
QJsonArray parse(const QByteArray &bytes,QString format,QString &error){
    auto fail=[&](QString message){error=message;return QJsonArray();};
    error.clear();
    if(bytes.isEmpty()||bytes.size()>1000000)return fail("Choose a nonempty file up to 1 MB.");
    QJsonArray raw;
    if(format=="json")raw=QJsonDocument::fromJson(bytes).array();
    else {
        auto table=format=="xlsx"?readWorkbook(bytes):format=="csv"?csv(QString::fromUtf8(bytes)):Table{};
        if(table.size()<2)return fail("Use a CSV or Excel table with valid headers, text identifiers and no formulas.");
        QStringList fields;
        for(auto cell:table.takeFirst()){
            auto key=cell.toString().trimmed().toLower();
            if(key.isEmpty()||fields.contains(key))return fail("Use unique column headers.");
            fields<<key;
        }
        for(auto k:keys.mid(0,5))if(!fields.contains(k))return fail("Missing column "+k);
        for(const auto &row:table){
            if(row.size()>fields.size())return fail("Too many values in one row.");
            QJsonObject p;
            for(int i=0;i<row.size();++i){
                auto key=fields[i];auto val=row[i].toString().trimmed();
                if(!keys.contains(key)||val.isEmpty())continue;
                if(numbers.contains(key)){
                    static const QRegularExpression decimal(R"(^[0-9]+(?:[.][0-9]{1,3})?$)");
                    if(!decimal.match(val).hasMatch())return fail("Check "+key);
                    p[key]=val.toDouble();
                }else{
                    if((key=="sku"||key=="barcode")&&row[i].typeId()!=QMetaType::QString)
                        return fail("Store the SKU and barcode as text.");
                    p[key]=val;
                }
            }
            raw.append(p);
        }
    }
    if(raw.isEmpty()||raw.size()>500)return fail("Import between 1 and 500 items.");
    QSet<QString> codes,skus;QJsonArray result;
    for(auto item:raw){
        auto p=item.toObject();auto id=p["sku"].toString().trimmed(),code=p["barcode"].toString().trimmed();
        auto unit=p.value("unit").toString("ea"),sym=p.value("symbology").toString("code128");
        if(id.isEmpty()||id.size()>120||!validCode(code,sym)||p["name"].toString().trimmed().isEmpty()||
           p["name"].toString().size()>120||codes.contains(code)||skus.contains(id)||
           (unit!="ea"&&unit!="kg"))return fail("Check name, unit, SKU and barcode on item "+QString::number(result.size()+1));
        codes.insert(code);skus.insert(id);
        QJsonObject clean{{"sku",id},{"barcode",code},{"name",p["name"].toString().trimmed()},
                          {"unit",unit},{"category",p.value("category").toString("General")},{"symbology",sym}};
        if(p.contains("hsn")){
            if(!p["hsn"].isString()||p["hsn"].toString().size()>16)return fail("Check HSN on "+id);
            clean["hsn"]=p["hsn"].toString().trimmed();
        }
        for(auto key:numbers){
            if(!p.contains(key)&&key!="price"&&key!="stock")continue;
            auto n=p.value(key).toDouble(-1);
            const bool quantity=key=="stock"||key=="reorder";
            auto scale=quantity?1000.:100.;
            if(n<0||n>(key=="tax"?100.:quantity?1000000.:21474836.47)||n!=std::round(n*scale)/scale||
               (key=="stock"&&unit=="ea"&&std::floor(n)!=n))return fail("Check "+key+" on "+id);
            clean[key]=n;
        }
        if(p.contains("regular")&&p["regular"].toDouble()<p["price"].toDouble())return fail("Regular price is below selling price.");
        result.append(clean);
    }
    return result;
}
}
