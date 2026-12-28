// Business dates use the same UTC+05:30 boundary as server/db.ts.
    static QDateTime businessTime(QString iso){
        return QDateTime::fromString(iso,Qt::ISODate).toOffsetFromUtc(19800);
    }
    QDate reportFrom,reportTo;
    QDate reportEnd() const {
        auto serverDay=QDate::fromString(text(data,"reportDay"),Qt::ISODate);
        if(serverDay.isValid())return serverDay;
        auto day=businessTime(text(data,"syncedAt")).date();
        return day.isValid()?day:QDateTime::currentDateTimeUtc().toOffsetFromUtc(19800).date();
    }
    // Retain a complete historical query only in this signed-in report view.
    Arr historicalSales;
    QDate historyFrom,historyThrough;
    QDateTime historyLoaded;
    void forgetHistory(){
        historicalSales={};historyFrom={};historyThrough={};historyLoaded={};
    }
    bool needsHistory() const {return reportDays==0&&reportFrom<reportEnd().addDays(-61);}
    bool hasHistory() const {
        return historyLoaded.isValid()&&reportFrom==historyFrom&&reportTo==historyThrough;
    }
    // A retried page or snapshot can contain the same confirmed bill twice.
    // Use one identity rule for transaction exports, performance and the till.
    static Arr uniqueBills(const Arr &sales){
        QSet<QString> seen;
        Arr result;
        for(QJsonValue sale:sales){
            auto id=sale["id"].toString();
            auto reference=sale["reference"].toString();
            if(!id.isEmpty()||!reference.isEmpty()){
                auto key=id.isEmpty()?"ref:"+reference:"id:"+id;
                if(seen.contains(key))continue;
                seen.insert(key);
            }
            result.append(sale);
        }
        return result;
    }
    Arr reportSales() const {
        if(needsHistory())return hasHistory()?uniqueBills(historicalSales):Arr{};
        return uniqueBills(data["sales"].toArray());
    }
    void loadHistory(QDate from,QDate through,Obj cursor={},Arr rows={}){
        if(disconnected){notice("Connect to load older sales.");return;}
        if(from.daysTo(through)>=31){notice("Choose up to 31 days for older sales.");return;}
        Obj body{{"from",from.toString(Qt::ISODate)},{"through",through.toString(Qt::ISODate)}};
        if(!cursor.isEmpty())body.insert("cursor",cursor);
        auto identity=profile;
        api("/native/report-history",body,[=](QJsonValue result) mutable {
            if(page!="receipts"||reportDays!=0||profile!=identity||!owner()||!screens().contains("receipts"))return;
            if(result["tenant"]!=str("tenant")||result["actor"]!=str("actor")){
                signedOut("Workspace changed. Sign in again.");return;
            }
            auto batch=result["sales"].toArray();
            auto next=result["next"];
            if(!result["sales"].isArray()||batch.size()>50||(!next.isNull()&&
               (batch.isEmpty()||!next.isObject()||next["at"]!=batch.last()["created_at"]||
                next["id"]!=batch.last()["id"]||next.toObject()==cursor))){
                notice("Incomplete sales history. Apply the dates again.");return;
            }
            for(QJsonValue sale:batch)rows.append(sale);
            if(rows.size()>2000||(rows.size()==2000&&!next.isNull())){
                notice("More than 2,000 sales. Choose a shorter period.");return;
            }
            if(!next.isNull()){loadHistory(from,through,next.toObject(),rows);return;}
            historicalSales=rows;historyLoaded=QDateTime::currentDateTimeUtc();
            reportFrom=historyFrom=from;reportTo=historyThrough=through;
            showPage("receipts");
        });
    }
    static QString sellerId(QJsonValue sale){
        return sale["cashier_id"].toString("Legacy · "+sale["cashier"].toString("Unassigned"));
    }
    QMap<QString,Obj> teamIndex() const {
        QMap<QString,Obj> staff;
        for(QJsonValue v:data["staff"].toArray())staff.insert(v["id"].toString(),v.toObject());
        return staff;
    }
    static QString saleDepartment(QJsonValue sale,const QMap<QString,Obj> &staff){
        return sale["cashier_department"].toString(staff.value(sellerId(sale))["department"].toString("Unknown"));
    }
    bool inReport(QJsonValue sale,const QMap<QString,Obj> &staff) const {
        auto day=businessTime(sale["created_at"].toString()).date();
        if(!day.isValid()||day<reportFrom||day>reportTo)return false;
        if(!reportStaff.isEmpty()&&reportStaff!=sellerId(sale))return false;
        if(!reportDept.isEmpty()&&reportDept!=saleDepartment(sale,staff))return false;
        if(!reportChannel.isEmpty()&&sale["channel"]!=reportChannel)return false;
        if(reportMethod.isEmpty())return true;
        for(QJsonValue p:sale["payments"].toArray())if(p["method"]==reportMethod)return true;
        return false;
    }
    struct SalesTotals {
        int bills=0,returns=0;
        qint64 gross=0,refund=0,tax=0,discount=0,units=0,paid=0;
        QMap<QString,qint64> methods;
        qint64 net() const {return gross-refund;}
        void add(QJsonValue sale){
            ++bills;
            const bool full=sale["status"]=="Refunded";
            auto total=sale["total"].toInteger();
            gross+=total;
            qint64 credited=0;
            auto record=[&](QJsonValue doc,int sign){
                if(!full){
                    tax+=sign*doc["tax"].toInteger();
                    discount+=sign*doc["discount"].toInteger();
                    for(QJsonValue line:doc["items"].toArray())units+=sign*qRound64(line["qty"].toDouble()*1000);
                }
                for(QJsonValue p:doc["payments"].toArray()){
                    auto amount=sign*p["amount"].toInteger();
                    methods[p["method"].toString("Other")]+=amount;
                    paid+=amount;
                }
            };
            // A legacy cancelled sale may have no matching credit rows.
            if(!full||!sale["credits"].toArray().isEmpty())record(sale,1);
            for(QJsonValue credit:sale["credits"].toArray()){
                record(credit,-1);credited+=credit["total"].toInteger();++returns;
            }
            refund+=full?total:sale["refundTotal"].toInteger(credited);
            if(full&&sale["credits"].toArray().isEmpty())++returns;
        }
        QStringList columns() const {
            return {number(bills),rupees(gross),rupees(refund),rupees(net()),rupees(bills?double(net())/bills:0),
                    number(units/1000.),number(returns),rupees(discount),rupees(tax),rupees(net()-paid)};
        }
    };
    void performance(const QMap<QString,Obj> &staff){
        SalesTotals overall;
        QMap<QString,SalesTotals> byStaff,periods;
        QMap<int,SalesTotals> hours;
        QMap<QString,QMap<int,SalesTotals>> shifts;
        QMap<QString,QString> names,depts,roles;
        QMap<QString,qint64> processed;
        QMap<QString,QString> processors;
        for(QJsonValue sale:reportSales()){
            if(!inReport(sale,staff))continue;
            auto when=businessTime(sale["created_at"].toString());
            int hour=when.time().hour();
            auto id=sellerId(sale);
            for(QJsonValue credit:sale["credits"].toArray()){
                auto key=credit["processed_by"].toString();
                if(!key.isEmpty()){
                    processed[key]+=credit["total"].toInteger();
                    processors[key]=staff.value(key)["name"].toString(credit["processed_name"].toString());
                }
            }
            auto person=staff.value(id);
            if(!names.contains(id)){
                names[id]=person["name"].toString(sale["cashier"].toString("Unassigned"));
                depts[id]=saleDepartment(sale,staff);
                roles[id]=person["role"].toString(sale["cashier_role"].toString("Historical"));
            }
            overall.add(sale);hours[hour].add(sale);byStaff[id].add(sale);shifts[id][hour].add(sale);
            auto day=when.date();
            periods["Day "+day.toString(Qt::ISODate)].add(sale);
            periods["Week "+day.addDays(1-day.dayOfWeek()).toString(Qt::ISODate)].add(sale);
            periods["Month "+day.toString("yyyy-MM")].add(sale);
        }
        auto *box=card(body,"Confirmed sales");
        label(box,number(overall.bills)+" bills · "+money(overall.net())+" net","brand");
        label(box,"Billed "+money(overall.gross)+" · Refunds "+money(overall.refund)+" · Returns "+number(overall.returns));
        label(box,"Average bill "+money(overall.bills?double(overall.net())/overall.bills:0)+" · Units sold "+number(overall.units/1000.));
        label(box,"Net tax "+money(overall.tax)+" · Net discount "+money(overall.discount)+" · Balance "+money(overall.net()-overall.paid));
        label(box,"Credits reduce the original sale. Staff totals follow the original seller. Weeks start Monday.","muted");
        if(!overall.bills){label(box,"No confirmed sales match the filters.");return;}
        const QStringList columns{"Bills","Billed INR","Refunded INR","Net INR","Average INR","Net units","Returns","Net discount INR","Net tax INR","Balance INR"};
        QList<QStringList> salesRows{QStringList{"Period (IST)"}+columns,QStringList{"Overall"}+overall.columns()};
        for(auto key:periods.keys())salesRows.append(QStringList{key}+periods[key].columns());
        if(reportFrom<reportTo){
            auto *chart=new RevenueChart;
            chart->start=reportFrom;
            for(auto d=reportFrom;d<=reportTo;d=d.addDays(1))
                chart->current.append(periods.value("Day "+d.toString(Qt::ISODate)).net());
            chart->setAccessibleName("Daily net sales");box->addWidget(chart);
        }
        button(box,"Overall sales CSV",[=]{csvFile("overall",salesRows);});
        auto *tender=card(body,"Net payments");
        QList<QStringList> paymentRows{{"Staff ID","Name","Payment method","Net INR"}};
        for(auto key:overall.methods.keys()){
            label(tender,key+" · "+money(overall.methods[key]));
            paymentRows.append(QStringList{"","All",key,rupees(overall.methods[key])});
        }
        auto *hourBox=card(body,"Hourly sales · IST");
        auto clock=[](int h){return QString("%1:00").arg(h,2,10,QChar('0'));};
        int peak=hours.firstKey(),quiet=peak;
        for(int h:hours.keys()){
            if(hours[h].net()>hours[peak].net())peak=h;
            if(hours[h].net()<hours[quiet].net())quiet=h;
        }
        label(hourBox,"Peak "+clock(peak)+" · Quietest active hour "+clock(quiet),"brand");
        QList<QStringList> hourRows{QStringList{"Staff ID","Name","Hour (IST)"}+columns};
        for(int h=0;h<24;++h){
            auto values=hours.value(h);
            hourRows.append(QStringList{"","All",clock(h)}+values.columns());
            if(values.bills)label(hourBox,clock(h)+" · "+number(values.bills)+" bills · "+number(values.units/1000.)+" units · "+money(values.net()));
        }
        auto *team=card(body,"Staff performance");
        QList<QStringList> staffRows{QStringList{"Staff ID","Name","Role","Department","Last login","Last active"}+columns};
        auto ids=byStaff.keys();
        std::sort(ids.begin(),ids.end(),[&](const QString &a,const QString &b){return byStaff.value(a).net()>byStaff.value(b).net();});
        for(auto id:ids){
            auto values=byStaff.value(id);
            auto person=staff.value(id);
            label(team,names[id]+" · "+money(values.net()),"brand");
            label(team,id+" · "+roles[id]+" · "+depts[id],"muted");
            label(team,number(values.bills)+" bills · "+number(values.units/1000.)+" units · Average "+money(double(values.net())/values.bills));
            label(team,"Refunds "+money(values.refund)+" · Discounts "+money(values.discount));
            staffRows.append(QStringList{id,names[id],roles[id],depts[id],text(person,"last_login"),text(person,"last_seen")}+values.columns());
            for(auto key:values.methods.keys())paymentRows.append(QStringList{id,names[id],key,rupees(values.methods[key])});
            for(int h:shifts[id].keys())hourRows.append(QStringList{id,names[id],clock(h)}+shifts[id][h].columns());
            button(team,"View transactions",[=]{reportStaff=id;reportTab=0;showPage("receipts");});
        }
        if(!processed.isEmpty()){
            label(team,"Refunds processed on selected bills","brand");
            for(const auto &key:processed.keys())label(team,processors[key]+" · "+key+" · "+money(processed[key]));
        }
        button(team,"Staff CSV",[=]{csvFile("staff",staffRows);});
        button(tender,"Payments CSV",[=]{csvFile("payments",paymentRows);});
        button(hourBox,"Hourly CSV",[=]{csvFile("hourly",hourRows);});
    }
