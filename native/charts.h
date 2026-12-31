#pragma once
class RevenueChart final: public QWidget {
public:
    QVector<double> current, prior;
    QDate start;
    int interval=1;
    explicit RevenueChart(QWidget *parent=nullptr):QWidget(parent){setMinimumHeight(206);}
    void paintEvent(QPaintEvent*) override {
        QPainter p(this);p.setRenderHint(QPainter::Antialiasing);
        auto font=p.font();font.setPixelSize(11);p.setFont(font);
        double maximum=12000;
        for(double v:current)maximum=qMax(maximum,v);
        for(double v:prior)maximum=qMax(maximum,v);
        maximum=std::ceil(maximum/4000)*4000;
        QStringList ticks;
        int left=30;
        for(int j=0;j<=4;j++){
            ticks<<"₹"+QString::number(maximum/400*j,'g',4);
            left=qMax(left,QFontMetrics(font).horizontalAdvance(ticks.last())+6);
        }
        QRectF area(left,19,qMax(1,width()-left-6),height()-50);
        for(int j=0;j<=4;j++){
            double y=area.bottom()-area.height()*j/4;
            p.setPen(QPen(QColor("#b7b7ab"),1,Qt::DashLine));
            p.drawLine(QPointF(area.left(),y),QPointF(area.right(),y));
            p.setPen(QColor("#82847e"));
            p.drawText(QRectF(0,y-9,left-4,18),Qt::AlignVCenter|Qt::AlignRight,ticks[j]);
        }
        auto curve=[&](QVector<double> values,bool active){
            QPolygonF points;
            for(int i=0;i<values.size();i++){
                double x=area.left()+i*area.width()/qMax<int>(1,values.size()-1);
                points<<QPointF(x,area.bottom()-values[i]*area.height()/maximum);
                if(active && i%qMax<int>(1,int(std::ceil(values.size()*64/area.width())))==0){
                    p.setPen(QColor("#82847e"));
                    p.drawText(QRectF(qBound(0.,x-28.,double(qMax(0,width()-56))),area.bottom()+10,56,18),Qt::AlignCenter,start.addDays(i*interval).toString("MMM d"));
                }
            }
            p.setPen(QPen(QColor(active?"#df7049":"#aeb2a8"),active?2.5:1.8,active?Qt::SolidLine:Qt::DashLine));
            p.drawPolyline(points);
        };
        curve(prior,false);curve(current,true);
    }
};
class ChannelChart final: public QWidget {
public:
    QVector<double> totals;
    ChannelChart(){setFixedHeight(146);}
    void paintEvent(QPaintEvent*)override {
        QPainter p(this);p.setRenderHint(QPainter::Antialiasing);
        QRect r(width()/2-61,12,122,122);
        p.setPen(QPen(QColor("#dcdcd2"),16));p.drawEllipse(r);
        double sum=0;for(auto v:totals)sum+=v;
        QStringList ink{"#df7049","#494d4d","#c8bea9"};int start=1440;
        for(int i=0;sum>0 && i<totals.size();i++){
            int angle=qRound(5760*totals[i]/sum);
            p.setPen(QPen(QColor(ink[i]),16));p.drawArc(r,start,-angle);start-=angle;
        }
        p.setPen(palette().color(QPalette::WindowText));
        auto f=p.font();f.setPixelSize(11);p.setFont(f);
        p.drawText(r.translated(0,-14),Qt::AlignCenter,"Total sales");
        f.setPixelSize(24);f.setBold(true);
        QString amount="₹"+QString::number(sum/100.0,'g',7);
        while(QFontMetrics(f).horizontalAdvance(amount)>97&&f.pixelSize()>11)f.setPixelSize(f.pixelSize()-1);
        p.setFont(f);p.drawText(r.translated(0,11),Qt::AlignCenter,amount);
    }
};
