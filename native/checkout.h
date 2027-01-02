    // Match the register's integer paise calculations and checkout fields.
    static QString normalPhone(QString phone){
        if(!QRegularExpression("^\\+?[0-9 ()-]{7,22}$").match(phone).hasMatch())return {};
        auto digits=QString(phone).remove(QRegularExpression("[^0-9]"));
        if(digits.size()==10&&!phone.startsWith("+"))digits.prepend("91");
        if(digits.size()==11&&digits.startsWith("0"))digits="91"+digits.mid(1);
        return QRegularExpression("^[1-9][0-9]{6,14}$").match(digits).hasMatch()?"+"+digits:QString();
    }
    static bool validGstin(QString id){
        static const QRegularExpression pattern("^(0[1-9]|[12][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$");
        if(!pattern.match(id).hasMatch())return false;
        int sum=0;
        for(int i=0;i<14;++i){
            int product=id.mid(i,1).toInt(nullptr,36)*(1+i%2);
            sum+=product/36+product%36;
        }
        return (36-sum%36)%36==id.right(1).toInt(nullptr,36);
    }
    static QString upiUri(const Obj &tenant,qint64 amount){
        auto upi=tenant.value("brand")["upi"].toString().trimmed();
        auto name=text(tenant,"name").trimmed();
        static const QRegularExpression format("^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$");
        if(name.isEmpty()||amount<=0||amount>2147483647||upi.size()>150||!format.match(upi).hasMatch())return {};
        return "upi://pay?pa="+QString::fromLatin1(QUrl::toPercentEncoding(upi))+
               "&pn="+QString::fromLatin1(QUrl::toPercentEncoding(name))+"&cu=INR&am="+rupees(amount);
    }
    static qint64 upiPortion(const Arr &payments){
        for(QJsonValue p:payments)if(p["method"]=="UPI")return p["amount"].toInteger();
        return 0;
    }
    static QString embeddedQr(const QString &payload,int side){
        if(payload.isEmpty())return {};
        auto image=codeImage(payload,side*3);
        QBuffer bytes;
        if(!bytes.open(QIODevice::WriteOnly)||!image.save(&bytes,"PNG"))return {};
        auto n=QString::number(side);
        return "<p align='center'><img width='"+n+"' height='"+n+"' src='data:image/png;base64,"+
               QString::fromLatin1(bytes.data().toBase64())+"'></p>";
    }
    QList<QPair<QString,qint64>> checkoutTotals(const Obj &quote) const {
        auto regime=data.value("tenant")["brand"]["taxSystem"].toString("Tax");
        qint64 saving=0,voucher=0;
        QList<int> rates;QMap<int,qint64> slabs;
        for(QJsonValue line:quote["items"].toArray()){
            auto qty=line["qty"].toDouble(),price=line["price"].toDouble();
            saving+=qMax<qint64>(0,qRound64(qty*line["regular"].toDouble(price))-qRound64(qty*price));
            voucher+=line["coupon_discount"].toInteger();
            int rate=line["tax"].toInt();
            if(!slabs.contains(rate))rates<<rate;
            slabs[rate]+=line["tax_amount"].toInteger();
        }
        QList<QPair<QString,qint64>> rows;
        rows.append({"Subtotal",quote["subtotal"].toInteger()+saving});
        auto discount=saving+quote["discount"].toInteger()-voucher;
        if(discount)rows.append({"Product discount",-discount});
        if(voucher)rows.append({"Coupon "+text(quote,"coupon"),-voucher});
        bool taxes=false;
        for(int rate:rates){
            auto amount=slabs[rate];if(!rate||!amount)continue;
            taxes=true;
            if(regime=="GST (intra-state)"){
                rows.append({"CGST "+number(rate/200.)+"%",amount/2});
                rows.append({"SGST "+number(rate/200.)+"%",amount-amount/2});
            }else rows.append({(regime=="GST (inter-state)"?QString("IGST"):regime)+" "+number(rate/100.)+"%",amount});
        }
        if(!taxes&&quote["tax"].toInteger())rows.append({"Tax",quote["tax"].toInteger()});
        rows.append({"Total",quote["total"].toInteger()});
        return rows;
    }
    void closePayment(){
        if(!paymentWindow)return;
        auto dlg=paymentWindow;paymentWindow=nullptr;paymentError=nullptr;dlg->reject();
    }
    void startCheckout(Obj displayed){
        if(cart.isEmpty()||paymentWindow||!checkDeadline())return;
        auto phone=mobile.trimmed();
        if(!phone.isEmpty()&&normalPhone(phone).isEmpty()){notice("Check the mobile number.");return;}
        if(!customerEmail.isEmpty()&&!QRegularExpression("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").match(customerEmail).hasMatch()){
            notice("Check the customer email address.");return;
        }
        auto current=localQuote(cart,coupon);
        if(current.isEmpty())return;
        if(current["total"]!=displayed["total"]||current["items"]!=displayed["items"]){
            checkout(current);notice("The cart changed. Review the updated totals.");return;
        }
        if(current["total"].toInteger()<=0||current["total"].toInteger()>2147483647){
            notice("Check the sale total before taking payment.");return;
        }
        if(str("storage")=="local"||disconnected){takePayment(current);return;}
        // One check at checkout, never one network round trip per scan.
        api("/native/quote",{{"items",cart},{"coupon",coupon}},[=](QJsonValue result){
            auto server=result.toObject();
            if(server["total"]!=current["total"]||server["subtotal"]!=current["subtotal"]||
               server["tax"]!=current["tax"]||server["discount"]!=current["discount"]){
                notice("Prices changed. Refresh the workspace before taking payment.");return;
            }
            takePayment(server);
        },false,[=](int status,QString error){
            if(!status||status==503){disconnected=true;takePayment(current);}
            else notice(error);
        });
    }
    void takePayment(Obj quote){
        if(paymentWindow||cart.isEmpty()||!cartArea||!checkDeadline())return;
        const auto tenant=data["tenant"].toObject();
        const bool cashOnly=disconnected&&str("storage")!="local";
        const qint64 total=quote["total"].toInteger();
        quote["coupon"]=coupon;quote["channel"]="Retail POS";quote["cashier"]=str("operator");
        quote["created_at"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODate);
        quote["footer"]=tenant.value("brand")["footer"];
        quote["merchant"]=tenant["name"];
        quote["customer"]=customerName.isEmpty()?"Walk-in customer":customerName;
        for(QJsonValue v:data["customers"].toArray())if(v["id"]==customerId)quote["customer"]=v["name"];
        if(!exchangeNote.isEmpty())quote["replacementFor"]=exchangeNote["reference"];
        if(!customerId.isEmpty()||!mobile.isEmpty())quote["points"]=total/100;
        auto *dlg=new QDialog(this,Qt::Dialog|Qt::FramelessWindowHint);
        dlg->setObjectName("checkoutDialog");dlg->setWindowTitle("Take payment");
        dlg->setAttribute(Qt::WA_DeleteOnClose);
        paymentWindow=dlg;
        connect(dlg,&QDialog::finished,this,[=]{
            if(paymentWindow==dlg){paymentWindow=nullptr;paymentError=nullptr;}
        });
        dlg->setStyleSheet("QDialog#checkoutDialog{background:"+QString(dark()?"#282a24":"#fffefa")+
            ";border:1px solid "+(dark()?"#aaa":"#24251e")+";border-radius:14px}"
            "QLineEdit,QComboBox,QPushButton{border-radius:6px} QLabel#brand{font-size:22px}");
        auto *frame=new QVBoxLayout(dlg);int pad=width()<500?15:25;
        frame->setContentsMargins(pad,pad,pad,pad);frame->setSpacing(14);
        auto *top=row(frame);auto *heading=label(top,"Take payment","brand");heading->setWordWrap(false);top->addStretch();
        auto *close=button(top,"×",[=]{dlg->reject();},"flat");close->setAccessibleName("Close checkout");close->setFixedWidth(32);
        auto *stack=new QStackedWidget;frame->addWidget(stack,1);
        auto *area=new QScrollArea;area->setWidgetResizable(true);area->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
        QScroller::grabGesture(area->viewport(),QScroller::TouchGesture);
#endif
        stack->addWidget(area);auto *form=new QWidget;
        auto *box=new QVBoxLayout(form);box->setContentsMargins(0,0,6,0);box->setSpacing(10);
        box->setSizeConstraint(QLayout::SetMinimumSize);area->setWidget(form);
        auto *bill=new QWidget;stack->addWidget(bill);
        auto *billBox=new QVBoxLayout(bill);billBox->setContentsMargins(0,0,0,0);
        auto *bar=row(billBox);
        const int compactHeight=596;
        auto fit=[=](bool expanded){
            int h=qMin(expanded?820:compactHeight,int(height()*.88));
            if(dlg->height()==h)return;
            dlg->resize(dlg->width(),h);
            if(dlg->isVisible())dlg->move(mapToGlobal(QPoint((width()-dlg->width())/2,(height()-h)/2)));
        };
        auto back=[=]{stack->setCurrentIndex(0);heading->setText("TAKE PAYMENT");};
        button(bar,"Back to payment",back);bar->addStretch();
        auto *widths=new QComboBox;widths->addItems({"58mm","80mm","A4"});widths->setCurrentText("80mm");
        widths->setAccessibleName("Preview paper size");bar->addWidget(widths);
        auto *summary=label(billBox,"","muted");
        auto *paper=paperBrowser();paper->setObjectName("documentPaper");
        auto *paperRow=row(billBox);paperRow->addStretch();paperRow->addWidget(paper,100);paperRow->addStretch();
        auto *amountBar=row(box);
        auto *amount=label(amountBar,money(total),"amount");amountBar->addStretch();
        amount->setStyleSheet("font-size:35px;font-weight:700");
        auto *preview=button(amountBar,"Preview bill",[]{});preview->setIcon(glyph("bills"));
        if(cashOnly)label(box,"Offline · Cash only. Final totals will be verified on sync.","muted");
        auto method=[=](QString caption,int i){
            auto *m=new QComboBox;m->setAccessibleName(caption);
            m->addItems({"Cash","Card","UPI","Wallet","Store credit"});
            m->setCurrentIndex(i);box->addWidget(m);return m;
        };
        label(box,"Payment method");auto *a=method("Payment method",0);a->setEnabled(!cashOnly);
        auto *cashLabel=label(box,"Cash received (optional)");
        auto *cash=new QLineEdit;cash->setAccessibleName(cashLabel->text());cash->setPlaceholderText(rupees(total));box->addWidget(cash);
        // Suggestions only fill the received amount. They never complete a sale.
        auto *tender=new QWidget;box->addWidget(tender);
        auto *shortcuts=new QHBoxLayout(tender);
        shortcuts->setContentsMargins(0,0,0,0);shortcuts->setSpacing(6);
        auto offer=[=](QString title,qint64 value){
            auto *pick=button(shortcuts,title,[=]{cash->setText(rupees(value));cash->selectAll();});
            pick->setAccessibleName("Cash received · "+title);
            pick->setStyleSheet("padding:5px 6px;font-size:12px");
            pick->setAutoDefault(false);
        };
        offer("Exact",total);
        qint64 previous=total;
        for(int step:{1000,5000,10000,50000,100000}){
            const qint64 next=(total/step+1)*step;
            if(next<=previous||next>2147483647||shortcuts->count()>=3)continue;
            offer("₹"+QString::number(next/100),next);
            previous=next;
        }
        auto *change=label(box,"");change->setStyleSheet("font-weight:700");
        auto tick=[=](QString title){
            auto *c=new QCheckBox(title);c->setAccessibleName(title);box->addWidget(c);return c;
        };
        auto *split=tick("Split payment");split->setEnabled(!cashOnly);
        auto *firstLabel=label(box,"First payment (INR)");
        auto *first=new QLineEdit;first->setAccessibleName(firstLabel->text());box->addWidget(first);
        for(auto *e:{cash,first}){e->setMaxLength(12);e->setInputMethodHints(Qt::ImhFormattedNumbersOnly);}
        auto *remaining=label(box,"");auto *b=method("Remaining payment method",1);
        auto *qr=tick("Include digital receipt QR on bill");qr->setChecked(true);
        auto *extra=button(box,"Customer GSTIN, address & payment reference",[]{},"flat");
        extra->setCheckable(true);extra->setIcon(glyph("right"));
        extra->setAccessibleName("Customer GSTIN, address & payment reference");
        extra->setStyleSheet("text-align:left;font-size:12px;padding:3px 0");
        auto *details=new QWidget;box->addWidget(details);auto *more=new QVBoxLayout(details);
        more->setContentsMargins(0,0,0,0);details->hide();
        connect(extra,&QPushButton::toggled,details,[=](bool open){
            details->setVisible(open);extra->setIcon(glyph(open?"drop":"right"));
            fit(open||split->isChecked()||a->currentText()=="UPI");
        });
        auto *gstin=field(more,"Customer GSTIN");gstin->setMaxLength(30);
        connect(gstin,&QLineEdit::textChanged,gstin,[=](QString s){if(s!=s.toUpper())gstin->setText(s.toUpper());});
        auto *address=field(more,"Billing address and PIN");address->setMaxLength(180);
        auto *refLabel=label(more,"");auto *ref=new QLineEdit;ref->setMaxLength(80);more->addWidget(ref);
        auto *ref2Label=label(more,"");auto *ref2=new QLineEdit;ref2->setMaxLength(80);more->addWidget(ref2);
        auto *image=label(box,"");image->setAccessibleName("UPI payment QR");image->setAlignment(Qt::AlignCenter);image->setFixedHeight(182);
        auto *openApp=button(box,"Pay in UPI app",[]{},"flat");
        auto *terminal=label(box,"Record payment after collection on your terminal or wallet.","muted");
        box->addStretch();
        // Keep the collection check and the outcome of the click in sight, even
        // when the QR, split fields or customer details fill the scroll area.
        auto *footer=new QWidget(dlg);footer->setObjectName("paymentFooter");frame->addWidget(footer);
        auto *actions=new QVBoxLayout(footer);actions->setContentsMargins(0,0,0,0);actions->setSpacing(8);
        auto *payee=label(actions,"");payee->setAlignment(Qt::AlignCenter);
        payee->setStyleSheet("font-weight:600");
        auto *verify=new QCheckBox(footer);verify->setAccessibleName("Verify UPI receipt");
        verify->setSizePolicy(QSizePolicy::Ignored,QSizePolicy::Preferred);
        verify->setStyleSheet("QCheckBox{font-weight:700;padding:7px 2px} QCheckBox::indicator{width:20px;height:20px}");
        actions->addWidget(verify);
        auto *error=label(actions,"");error->setAccessibleName("Payment status");
        error->setStyleSheet(dark()?"color:#ffb4a3;font-weight:700":"color:#9f301b;font-weight:700");
        error->hide();paymentError=error;
        auto *complete=new QPushButton("Complete sale  ·  "+money(total),footer);
        complete->setAccessibleName("Complete sale");complete->setObjectName("primary");
        complete->setMinimumHeight(44);complete->setCursor(Qt::PointingHandCursor);actions->addWidget(complete);
        connect(stack,&QStackedWidget::currentChanged,footer,[=](int n){footer->setVisible(n==0);});
        connect(verify,&QCheckBox::toggled,footer,[=](bool checked){
            if(checked)error->hide();
        });
        auto payments=[=]{
            Arr result;const bool two=split->isChecked();
            const qint64 part=two?qint64(paiseValue(first)):total;
            if(two&&(part<=0||part>=total||a->currentText()==b->currentText()))return result;
            result.append(Obj{{"method",a->currentText()},{"amount",part},{"ref",ref->text().trimmed()}});
            if(two)result.append(Obj{{"method",b->currentText()},{"amount",total-part},{"ref",ref2->text().trimmed()}});
            return result;
        };
        auto redraw=[=]{
            const bool two=split->isChecked(),singleCash=!two&&a->currentText()=="Cash";
            cash->setVisible(singleCash);cashLabel->setVisible(singleCash);
            tender->setVisible(singleCash);
            change->setVisible(singleCash&&!cash->text().isEmpty());
            auto received=paiseValue(cash);
            change->setText(received<0?"Enter a valid cash amount.":received==total?"Exact cash · No change":
                QString(received<total?"Still due":"Change due")+" · "+money(std::abs(received-total)));
            firstLabel->setVisible(two);first->setVisible(two);remaining->setVisible(two);b->setVisible(two);
            remaining->setText("Remaining "+money(total-qMax(0.,paiseValue(first))));
            refLabel->setText(a->currentText()+" reference");ref->setAccessibleName(refLabel->text());
            ref2Label->setText(b->currentText()+" reference");ref2->setAccessibleName(ref2Label->text());
            ref2Label->setVisible(two);ref2->setVisible(two);
            const auto pay=payments();const auto upi=upiPortion(pay);
            auto link=upiUri(tenant,upi);
            verify->setChecked(false);
            auto pix=link.isEmpty()?QImage():codeImage(link,182);
            const bool ready=!pix.isNull();
            image->setVisible(ready);image->setPixmap(QPixmap::fromImage(pix));
            if(dlg->isVisible())fit(two||upi>0||extra->isChecked());
            if(ready&&!first->hasFocus())QTimer::singleShot(0,image,[=]{area->ensureWidgetVisible(image,0,15);});
            payee->setVisible(ready);
            payee->setText(ready?tenant.value("brand")["upi"].toString()+" · "+money(upi):
                link.isEmpty()?"Set a valid Merchant UPI ID in Settings, then reopen checkout.":"Unable to generate the UPI QR. Reopen checkout.");
            openApp->setVisible(ready);verify->setVisible(ready);
            verify->setText("I verified "+money(upi)+" by UPI\nin the merchant account");
            terminal->setVisible(!upi&&(a->currentText()!="Cash"||two));
            // A disabled button can't explain what is blocking checkout.
            // Validation below runs on every attempt, before any write.
            error->setText(upi&&!ready?payee->text():QString());
            error->setVisible(upi&&!ready);
        };
        for(auto *m:{a,b})connect(m,&QComboBox::currentIndexChanged,dlg,[=]{
            (m==a?ref:ref2)->clear();redraw();
        });
        connect(split,&QCheckBox::toggled,dlg,redraw);
        for(auto *e:{cash,first})connect(e,&QLineEdit::textChanged,dlg,redraw);
        auto sameMerchant=[=]{
            auto part=upiPortion(payments());
            return !part||upiUri(data["tenant"].toObject(),part)==upiUri(tenant,part);
        };
        connect(openApp,&QPushButton::clicked,dlg,[=]{
            const auto uri=upiUri(tenant,upiPortion(payments()));
            if(!sameMerchant()||uri.isEmpty()){notice("Reopen checkout to verify the merchant.");return;}
            if(!QDesktopServices::openUrl(QUrl::fromEncoded(uri.toUtf8())))notice("Scan the QR with a UPI app on your phone.");
        });
        auto draft=[=]()mutable{
            quote["payments"]=payments();
            quote["details"]=Obj{{"gstin",gstin->text().trimmed()},{"address",address->text().trimmed()},{"qr",qr->isChecked()}};
            quote["seller"]=tenant;
            return quote;
        };
        auto render=[=]()mutable{
            auto doc=draft();auto size=widths->currentText();
            paper->setMaximumWidth(size=="58mm"?268:size=="80mm"?365:640);
            paper->setHtml(paperHtml(doc,"Unpaid preview",size=="58mm"));
            summary->setText(payments().isEmpty()?"Complete the split to preview payment amounts.":
                QString("Unpaid preview · Invoice number")+(qr->isChecked()?" and receipt QR":"")+" issued after checkout.");
        };
        connect(preview,&QPushButton::clicked,dlg,[=]()mutable{
            if(!sameMerchant()){notice("Reopen checkout to verify the merchant.");return;}
            heading->setText("BILL PREVIEW");fit(true);stack->setCurrentIndex(1);render();
        });
        connect(widths,&QComboBox::currentTextChanged,dlg,render);
        button(billBox,"Save unpaid bill PDF",[=]()mutable{
            if(!sameMerchant()||payments().isEmpty()){summary->setText("Review the merchant and payment amounts.");return;}
            savePaper(draft(),"Unpaid preview",widths->currentText());
        });
        button(billBox,"Continue to payment",back,"primary");
        auto op=uuid();
        connect(complete,&QPushButton::clicked,dlg,[=]()mutable{
            if(dlg!=paymentWindow||stack->currentIndex()!=0)return;
            if(waiting){notice("Checking workspace access. Try Complete sale again in a moment.");return;}
            if(!checkDeadline())return;
            const auto pay=payments();
            auto fail=[=](QString why,QWidget *field=nullptr){
                notice(why);
                if(field){field->setFocus(Qt::OtherFocusReason);area->ensureWidgetVisible(field,0,12);}
            };
            if(pay.isEmpty()){
                if(a->currentText()==b->currentText())fail("Choose a different method for the remaining amount.",b);
                else fail("Enter a first payment above zero and below "+money(total)+".",first);
                return;
            }
            if(!split->isChecked()&&a->currentText()=="Cash"&&!cash->text().isEmpty()&&paiseValue(cash)<total){
                fail("Check cash received. The full amount is still required.",cash);return;
            }
            if(upiPortion(pay)){
                if(!sameMerchant()){fail("The merchant changed. Reopen checkout to verify the UPI ID.");return;}
                if(upiUri(tenant,upiPortion(pay)).isEmpty()||image->isHidden()){
                    fail(payee->text());return;
                }
                if(!verify->isChecked()){
                    fail("Verify the deposit, then tick the box above.");
                    verify->setFocus(Qt::OtherFocusReason);return;
                }
            }
            auto tax=gstin->text().trimmed().toUpper();
            if(!tax.isEmpty()&&!validGstin(tax)){
                extra->setChecked(true);fail("Check the customer GSTIN format and check digit.",gstin);return;
            }
            if(!exchangeNote.isEmpty()&&disconnected&&str("storage")!="local"){fail("Reconnect to verify the exchange.");return;}
            Obj input{{"items",cart},{"payments",pay},{"coupon",coupon},{"address",address->text().trimmed()},
                      {"gstin",tax},{"qr",qr->isChecked()}};
            if(!exchangeNote.isEmpty())input["exchange"]=exchangeNote;
            if(!customerId.isEmpty())input["customer_id"]=customerId;
            if(!mobile.trimmed().isEmpty()){
                input["phone"]=mobile.trimmed();
                if(customerId.isEmpty()){
                    if(!customerName.isEmpty())input["name"]=customerName;
                    if(!customerEmail.isEmpty())input["email"]=customerEmail;
                }
            }
            submitSale(input,op,draft(),widths->currentText());
        });
        redraw();
        for(auto *b:dlg->findChildren<QPushButton*>())b->setAutoDefault(false);
        dlg->resize(qMin(495,width()-24),qMin(compactHeight,int(height()*.88)));
        dlg->open();
    }
