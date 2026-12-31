    void overview(){
        auto *period=new QComboBox;
        for(int n:{7,14,30})period->addItem("Last "+QString::number(n)+" days",n);
        period->setCurrentIndex(period->findData(days));
        if(width()>760)period->setMinimumWidth(138);
        actions->addWidget(period);
        connect(period,&QComboBox::activated,this,[=]{if(!waiting){days=period->currentData().toInt();showPage("home");}});
        if(screens().contains("sale"))button(actions,"Open POS",[this]{showPage("sale");},"primary")->setIcon(glyph("scanner"));
        QDate start=reportEnd().addDays(1-days);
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
        QVector<Bucket> daily(days);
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
            int day=start.daysTo(businessTime(sale["created_at"].toString()).date());
            if(day< -days||day>=days)continue;
            double net=sale["total"].toDouble()-sale["refundTotal"].toDouble();
            auto &b=day<0?prev:cur;b.total+=net;b.count++;
            if(!sale["customer_id"].toString().isEmpty())b.customers.insert(sale["customer_id"].toString());
            if(day<0){prior[(day+days)/interval]+=net;continue;}
            daily[day].total+=net;
            daily[day].count++;
            const auto customer=sale["customer_id"].toString();
            if(!customer.isEmpty())daily[day].customers.insert(customer);
            current[day/interval]+=net;
            auto i=channels.indexOf(source);if(i>=0)totals[i]+=net;
            if(latest.size()<5)latest.append(sale);
            for(QJsonValue line:sale["items"].toArray())sold[line["product_id"].toString()]+=line["qty"].toDouble();
            for(QJsonValue note:sale["credits"].toArray())for(QJsonValue line:note["items"].toArray())sold[line["product_id"].toString()]-=line["qty"].toDouble();
        }
        // Draw the arrow independently of the platform font's Unicode coverage.
        auto diagonal=[](bool down,QColor color,int side){
            QPixmap px(side*2,side*2);px.fill(Qt::transparent);px.setDevicePixelRatio(2);
            QPainter painter(&px);painter.setRenderHint(QPainter::Antialiasing);
            painter.scale(side/12.,side/12.);
            if(down){painter.translate(0,12);painter.scale(1,-1);}
            painter.setPen(QPen(color,1.2,Qt::SolidLine,Qt::RoundCap));
            painter.drawLine(2,10,10,2);painter.drawLine(3,2,10,2);painter.drawLine(10,2,10,9);
            painter.end();return px;
        };
        auto *grid=new QGridLayout;body->addLayout(grid);grid->setSpacing(14);
        const int columns=width()<1100?2:4;
        if(width()<420)grid->setSpacing(8);
        QStringList labels{"Total revenue","Transactions","Avg. order value","Active customers"};
        QStringList icons{"wallet","bills","orders","customers"};
        for(int n=0;n<4;n++){
            auto *cell=new QVBoxLayout;grid->addLayout(cell,n/columns,n%columns);
            auto *metric=card(cell);metric->setSpacing(8);
            if(width()>=1180)metric->setContentsMargins(17,16,17,14);
            if(width()<420)metric->setContentsMargins(8,10,8,10);
            if(!n)metric->parentWidget()->setStyleSheet("QFrame#card{background:#ffdd36;border:1px solid #151612} QLabel{color:#151612}");
            auto *head=row(metric);
            auto *symbol=new QLabel;
            QPixmap icon=glyph(icons[n]).pixmap(17,17);
            QStringList fills{"#262823","#f0eaf5","#e8f1e5","#e9eff5"};
            QStringList inks{"#fffefa","#89569f","#357743","#48799d"};
            QPainter tint(&icon);tint.setCompositionMode(QPainter::CompositionMode_SourceIn);
            tint.fillRect(icon.rect(),QColor(inks[n]));tint.end();
            symbol->setPixmap(icon);symbol->setAlignment(Qt::AlignCenter);
            int side=width()<480?21:30;symbol->setFixedSize(side,side);
            symbol->setStyleSheet("background:"+fills[n]);head->addWidget(symbol);
            auto *caption=label(head,labels[n]);
            caption->setStyleSheet(width()<420?"font-weight:700;font-size:10px":"font-weight:700;font-size:12px");
            head->setStretchFactor(caption,1);
            double value=cur.value(n),before=prev.value(n);
            double delta=before?(value-before)/before*100:0;
            auto *figures=row(metric);
            auto *amount=label(figures,n%2?number(value):money(value),"amount");
            figures->setStretchFactor(amount,1);
            QString amountText=amount->text();
            int maxWidth=(width()-(width()>760?railWidth()+50:42))/columns-(width()<420?26:46);
            QFont face("Barlow Condensed ExtraBold");face.setPixelSize(36);face.setWeight(QFont::ExtraBold);
            if(width()>=1180 && QFontMetrics(face).horizontalAdvance(amountText)+65<maxWidth){
                const QColor ink(QStringList{"#da764d","#9c86b9","#6e9c7a","#7998b8"}[n]);
                double low=daily.first().value(n),high=1;
                for(const auto &sample:daily){
                    low=qMin(low,sample.value(n));high=qMax(high,sample.value(n));
                }
                QPixmap plot(112,54);plot.fill(Qt::transparent);
                QPainter p(&plot);p.setRenderHint(QPainter::Antialiasing);p.scale(1.6,1.6);
                QPainterPath line;
                for(int j=0;j<days;++j){
                    const double x=1+68.*j/qMax(1,days-1);
                    const double y=28-23*(daily[j].value(n)-low)/qMax(1.,high-low);
                    if(j)line.lineTo(x,y);else line.moveTo(x,y);
                }
                auto shade=line;shade.lineTo(69,33);shade.lineTo(1,33);shade.closeSubpath();
                QLinearGradient fill(0,5,0,33);QColor tint(ink);
                tint.setAlpha(48);fill.setColorAt(0,tint);tint.setAlpha(0);fill.setColorAt(1,tint);
                p.fillPath(shade,fill);p.setPen(QPen(ink,1.8,Qt::SolidLine,Qt::RoundCap,Qt::RoundJoin));
                p.drawPath(line);p.end();plot.setDevicePixelRatio(2);
                auto *spark=new QLabel;spark->setObjectName("dailyTrend");
                spark->setPixmap(plot);spark->setFixedSize(56,27);figures->addWidget(spark);
            }
            for(int size=36;size>=14;size-=2){
                QFont f("Barlow Condensed ExtraBold");f.setPixelSize(size);f.setWeight(QFont::ExtraBold);
                if(QFontMetrics(f).horizontalAdvance(amountText)<maxWidth||size==14){
                    amount->setStyleSheet("font-size:"+QString::number(size)+"px");break;
                }
            }
            auto *deltaRow=row(metric);deltaRow->setSpacing(5);
            auto *badge=new QFrame;badge->setObjectName("metricChange");
            badge->setStyleSheet(delta<0?"QFrame#metricChange{background:#fce6de;border-radius:5px}":"QFrame#metricChange{background:#eaf4e5;border-radius:5px}");
            auto *trend=new QHBoxLayout(badge);trend->setContentsMargins(5,0,5,0);trend->setSpacing(3);
            if(width()>=480){
                auto *arrow=new QLabel;arrow->setPixmap(diagonal(delta<0,delta<0?"#952f18":"#246344",9));trend->addWidget(arrow);
            }
            auto *change=label(trend,(delta<0?QString("-"):QString())+QString::number(std::abs(delta),'f',1)+"%");
            change->setWordWrap(false);change->setStyleSheet(delta<0?"font-size:10px;color:#952f18":"font-size:10px;color:#246344");
            badge->setFixedHeight(18);deltaRow->addWidget(badge);
            if(width()>480)label(deltaRow,"vs. prior period","muted")->setStyleSheet("font-size:10px");
            deltaRow->addStretch();
        }
        auto pair=[&]{
            auto *layout=new QBoxLayout(width()>=1040?QBoxLayout::LeftToRight:QBoxLayout::TopToBottom);
            body->addLayout(layout);layout->setSpacing(18);return layout;
        };
        auto *plots=pair();
        auto *revenue=card(plots);
        auto stylePanel=[&](QVBoxLayout *panel){
            if(width()<1040)return;
            panel->setContentsMargins(20,20,20,17);panel->setSpacing(6);
        };
        stylePanel(revenue);
        auto *top=row(revenue);
        label(top,"Revenue overview","brand");top->addStretch();
        auto *group=new QComboBox;group->addItems({"Daily","3-day"});group->setCurrentIndex(threeDay?1:0);
        if(width()>=1040)group->setStyleSheet("font-size:11px;padding:3px 8px;min-height:20px");
        top->addWidget(group);
        connect(group,&QComboBox::activated,this,[=](int i){if(!waiting){threeDay=i==1;showPage("home");}});
        label(revenue,"Sales performance over time","muted");
        if(width()>=1040)revenue->addSpacing(11);
        auto *legend=row(revenue);
        for(int i=0;i<2;++i){
            auto *sample=new QLabel;
            QPixmap segment(19,8);segment.fill(Qt::transparent);
            QPainter brush(&segment);
            brush.setPen(QPen(QColor(i?"#96998e":"#f3452d"),2,i?Qt::DashLine:Qt::SolidLine));
            brush.drawLine(0,4,18,4);brush.end();
            sample->setPixmap(segment);legend->addWidget(sample);
            label(legend,i?"Previous period":"This period","muted")->setStyleSheet("font-size:11px");
            legend->addSpacing(10);
        }
        legend->addStretch();
        auto *chart=new RevenueChart;chart->current=current;chart->prior=prior;chart->start=start;chart->interval=interval;
        revenue->addWidget(chart,1);
        auto *distribution=card(plots,"Sales by channel");stylePanel(distribution);label(distribution,"Revenue distribution","muted");
        if(width()>=1040)distribution->parentWidget()->setMinimumHeight(344);
        auto *ring=new ChannelChart;ring->totals=totals;distribution->addWidget(ring);
        if(width()>=1040){plots->setStretch(0,64);plots->setStretch(1,36);}
        for(int j=0;j<channels.size();j++){
            auto *r=row(distribution);r->setSpacing(4);
            auto *dot=label(r,"");dot->setFixedSize(8,8);
            dot->setStyleSheet("border-radius:4px;background:"+QStringList{"#df7049","#737773","#c8bea9"}[j]);
            auto *filter=button(r,channels[j],[=]{channel=channel==channels[j]?"":channels[j];showPage("home");},"flat");
            filter->setStyleSheet("font-weight:400;min-height:15px;padding:3px;"+QString(channel==channels[j]?"text-decoration:underline;":""));
            r->addStretch();label(r,number(cur.total?qRound(100*totals[j]/cur.total):0)+"%");
        }
        auto *summary=pair();
        auto *recent=card(summary);stylePanel(recent);
        auto *recentHead=row(recent);label(recentHead,"Recent transactions","brand");recentHead->addStretch();
        button(recentHead,"View all",[this]{showPage("receipts");},"flat")->setIcon(glyph("right"));
        label(recent,"Latest activity across your channels","muted");
        if(latest.isEmpty()){recent->addSpacing(36);label(recent,"No transactions in this period.","muted")->setAlignment(Qt::AlignCenter);}
        for(QJsonValue s:latest)label(recent,s["reference"].toString()+" · "+s["channel"].toString()+" · "+money(netTotal(s)));
        recent->addStretch();
        auto *popular=card(summary);stylePanel(popular);
        auto *productsHead=row(popular);label(productsHead,"Top products","brand");productsHead->addStretch();
        if(screens().contains("inventory")){
            auto *open=button(productsHead,"",[this]{showPage("inventory");});
            open->setIcon(QIcon(diagonal(false,dark()?"#caccc4":"#60655b",12)));open->setIconSize(QSize(12,12));
            open->setAccessibleName("Open inventory");open->setToolTip("Open inventory");
            open->setStyleSheet("padding:2px;min-height:20px;border-radius:5px");open->setFixedWidth(27);
        }
        label(popular,"Best sellers by units sold","muted");
        QList<Obj> rows;
        for(QJsonValue p:data["products"].toArray())rows<<p.toObject();
        std::stable_sort(rows.begin(),rows.end(),[&](const Obj&a,const Obj&b){return sold.value(text(a,"id"))>sold.value(text(b,"id"));});
        int n=0;
        for(auto p:rows){
            auto *r=row(popular);
            if(!text(p,"image").isEmpty()){
                auto *pic=new QLabel;pic->setFixedWidth(34);r->addWidget(pic);photo(pic,text(p,"image"),{32,32});
            }
            auto *labels=new QVBoxLayout;r->addLayout(labels,1);labels->setSpacing(1);
            label(labels,text(p,"name"))->setStyleSheet("font-weight:700");
            label(labels,text(p,"category"),"muted");
            label(r,number(sold.value(text(p,"id")))+" sold","muted");
            if(++n==4)break;
        }
        if(!n){popular->addSpacing(36);label(popular,"No products yet.","muted")->setAlignment(Qt::AlignCenter);}popular->addStretch();
        if(width()>=1040){summary->setStretch(0,64);summary->setStretch(1,36);}
    }
