    void overview(){
        auto *period=new QComboBox;
        for(int n:{7,14,30})period->addItem("Last "+QString::number(n)+" days",n);
        period->setCurrentIndex(period->findData(days));
        actions->addWidget(period);
        connect(period,&QComboBox::activated,this,[=]{if(!waiting){days=period->currentData().toInt();showPage("home");}});
        if(screens().contains("sale"))button(actions,"Open POS",[this]{showPage("sale");},"primary")->setIcon(glyph("scanner"));
        QDate start=QDate::currentDate().addDays(1-days);
        struct Bucket {
            double total=0;
            int count=0;
            QSet<QString> customers;
            double value(int i)const{
                if(!i)return total;
                if(i==1)return count;
                if(i==2)return count?total/count:0;
                return customers.size();
            }
        } cur,prev;
        QVector<double> totals{0,0,0};
        QStringList channels{"Retail POS","E-commerce","Events"};
        int interval=threeDay?3:1;
        QVector<double> current((days+interval-1)/interval),prior(current.size());
        QMap<QString,double> sold;
        Arr latest;
        for(QJsonValue sale:data["sales"].toArray()){
            if(sale["status"]=="Refunded")continue;
            QString source=sale["channel"].toString();
            if(!channel.isEmpty()&&channel!=source)continue;
            int day=start.daysTo(QDateTime::fromString(sale["created_at"].toString(),Qt::ISODate).toLocalTime().date());
            if(day< -days||day>=days)continue;
            double net=sale["total"].toDouble()-sale["refundTotal"].toDouble();
            auto &b=day<0?prev:cur;b.total+=net;b.count++;
            if(sale["customer_id"].isString())b.customers.insert(sale["customer_id"].toString());
            if(day<0){prior[(day+days)/interval]+=net;continue;}
            current[day/interval]+=net;
            auto i=channels.indexOf(source);if(i>=0)totals[i]+=net;
            if(latest.size()<5)latest.append(sale);
            for(QJsonValue line:sale["items"].toArray())sold[line["product_id"].toString()]+=line["qty"].toDouble();
            for(QJsonValue note:sale["credits"].toArray())for(QJsonValue line:note["items"].toArray())sold[line["product_id"].toString()]-=line["qty"].toDouble();
        }
        auto *grid=new QGridLayout;body->addLayout(grid);grid->setSpacing(14);
        const int columns=width()<1100?2:4;
        if(width()<420)grid->setSpacing(8);
        QStringList labels{"Total revenue","Transactions","Avg. order value","Active customers"};
        QStringList icons{"wallet","bills","orders","customers"};
        for(int n=0;n<4;n++){
            auto *cell=new QVBoxLayout;grid->addLayout(cell,n/columns,n%columns);
            auto *metric=card(cell);metric->setSpacing(8);
            if(width()<420)metric->setContentsMargins(8,10,8,10);
            if(!n)metric->parentWidget()->setStyleSheet("QFrame#card{background:#ffdd36;border:1px solid #151612} QLabel{color:#151612}");
            auto *head=row(metric);
            auto *symbol=new QLabel;symbol->setPixmap(glyph(icons[n]).pixmap(17,17));head->addWidget(symbol);
            label(head,labels[n])->setStyleSheet(width()<420?"font-weight:700;font-size:10px":"font-weight:700;font-size:12px");
            double value=cur.value(n),before=prev.value(n);
            double delta=before?(value-before)/before*100:0;
            auto *amount=label(metric,n%2?number(value):money(value),"amount");
            QString amountText=amount->text();
            int maxWidth=(width()-(width()>760?railWidth()+50:42))/columns-(width()<420?26:46);
            for(int size=36;size>=14;size-=2){
                QFont f("Barlow Condensed ExtraBold");f.setPixelSize(size);f.setWeight(QFont::ExtraBold);
                if(QFontMetrics(f).horizontalAdvance(amountText)<maxWidth||size==14){
                    amount->setStyleSheet("font-size:"+QString::number(size)+"px");break;
                }
            }
            auto *change=label(metric,QString::number(delta,'f',1)+"%   vs. prior period","muted");
            change->setStyleSheet("font-size:11px;color:"+QString(delta<0?"#b44833":dark()&&n?"#a8d7a8":"#296348"));
        }
        auto pair=[&]{
            auto *layout=new QBoxLayout(width()>=1040?QBoxLayout::LeftToRight:QBoxLayout::TopToBottom);
            body->addLayout(layout);layout->setSpacing(18);return layout;
        };
        auto *plots=pair();
        auto *revenue=card(plots);
        auto *top=row(revenue);
        label(top,"Revenue overview","brand");top->addStretch();
        auto *group=new QComboBox;group->addItems({"Daily","3-day"});group->setCurrentIndex(threeDay?1:0);
        top->addWidget(group);
        connect(group,&QComboBox::activated,this,[=](int i){if(!waiting){threeDay=i==1;showPage("home");}});
        label(revenue,"Sales performance over time","muted");
        label(revenue,"—  This period       - -  Previous period","muted");
        auto *chart=new RevenueChart;chart->current=current;chart->prior=prior;chart->start=start;chart->interval=interval;
        revenue->addWidget(chart,1);
        auto *distribution=card(plots,"Sales by channel");label(distribution,"Revenue distribution","muted");
        auto *ring=new ChannelChart;ring->totals=totals;distribution->addWidget(ring);
        if(width()>=1040){plots->setStretch(0,64);plots->setStretch(1,36);}
        for(int j=0;j<channels.size();j++){
            auto *r=row(distribution);
            auto *filter=button(r,channels[j],[=]{channel=channel==channels[j]?"":channels[j];showPage("home");},"flat");
            if(channel==channels[j])filter->setStyleSheet("text-decoration:underline");
            r->addStretch();label(r,number(cur.total?qRound(100*totals[j]/cur.total):0)+"%");
        }
        auto *summary=pair();
        auto *recent=card(summary,"Recent transactions");
        label(recent,"Latest activity across your channels","muted");
        if(latest.isEmpty())label(recent,"No transactions in this period.","muted");
        for(QJsonValue s:latest)label(recent,s["reference"].toString()+" · "+s["channel"].toString()+" · "+money(netTotal(s)));
        button(recent,"View all",[this]{showPage("receipts");},"flat");recent->addStretch();
        auto *popular=card(summary,"Top products");label(popular,"Best sellers by units sold","muted");
        QList<Obj> rows;
        for(QJsonValue p:data["products"].toArray())rows<<p.toObject();
        std::stable_sort(rows.begin(),rows.end(),[&](const Obj&a,const Obj&b){return sold.value(text(a,"id"))>sold.value(text(b,"id"));});
        int n=0;
        for(auto p:rows){
            auto *r=row(popular);label(r,text(p,"name"));r->addStretch();
            label(r,number(sold.value(text(p,"id")))+" sold","muted");
            if(++n==4)break;
        }
        if(!n)label(popular,"No products yet.","muted");popular->addStretch();
        if(width()>=1040){summary->setStretch(0,64);summary->setStretch(1,36);}
    }
