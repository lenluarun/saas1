#include "../native/stockFiles.h"
#include <cassert>
int main(int argc,char** argv){
    QCoreApplication app(argc,argv);
    QJsonObject p{{"sku","0001"},{"name","Rice, \"fine\""},{"barcode","0012345678"},{"stock",2.345},
       {"price",12345},{"regular",12500},{"unit","kg"},{"tax",1850},{"category","Food"}};
    QString error;
    for(QString format:{"xlsx","csv","json"}){
        auto bytes=StockFiles::encode({p},format);
        auto rows=StockFiles::parse(bytes,format,error);
        if(rows.isEmpty()){qCritical()<<format<<error;return 1;}
        auto first=rows.at(0).toObject();
        assert(first["sku"]==p["sku"]&&first["barcode"]==p["barcode"]&&first["stock"]==p["stock"]);
        assert(first["name"]==p["name"]&&first["price"]==123.45&&first["tax"]==18.5);
        assert(StockFiles::parse(StockFiles::encode({p,p},format),format,error).isEmpty());
        if(argc>1&&format=="xlsx"){QFile output(argv[1]);assert(output.open(QIODevice::WriteOnly));output.write(bytes);}
    }
    if(argc>2){QFile input(argv[2]);assert(input.open(QIODevice::ReadOnly));
        auto rows=StockFiles::parse(input.readAll(),"xlsx",error);assert(rows.size()==1&&rows.at(0)["sku"]=="0001");}
    assert(StockFiles::validCode("4006381333931","ean13")&&!StockFiles::validCode("4006381333930","ean13"));
    assert(StockFiles::validCode("036000291452","upca"));
    p["name"]=" =1+1";assert(StockFiles::encode({p},"csv").contains("' =1+1"));
    for(QByteArray raw:{"name,sku,barcode,price,stock\n\"unclosed,b,c,1,2",
        "name,sku,barcode,price,stock\na,b,c,1.999,2","name,sku,barcode,price,stock\na,b,c,1,0.1",
        "name,sku,barcode,price,stock\na,b,c,1,-1","name,sku,barcode,price,stock\na,b,c,=5,2"})
        assert(StockFiles::parse(raw,"csv",error).isEmpty());
    assert(StockFiles::parse(StockFiles::archive({{"xl/worksheets/sheet1.xml","<worksheet><f>1+1</f></worksheet>"}}),"xlsx",error).isEmpty());
    qInfo()<<"Inventory file checks passed";
}