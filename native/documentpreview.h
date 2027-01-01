    // Keep draft previews entirely on-device. No issue number, QR token or sale
    // is allocated until the operator submits the underlying form.
    static Obj invoiceQuote(Obj doc,double percent){
        Arr rows;
        double subtotal=0,discount=0,tax=0;
        for(QJsonValue v:doc["items"].toArray()){
            double qty=v["quantity"].toDouble(),price=v["price"].toDouble();
            double gross=std::round(qty*price);
            double off=std::round(gross*v["discount"].toDouble()/100);
            off+=std::round((gross-off)*percent/100);
            double vat=std::round((gross-off)*v["tax"].toDouble()/100);
            rows.append(Obj{{"name",v["label"]},{"qty",qty},{"price",price},{"taxRate",v["tax"]},
                            {"offRate",v["discount"]},{"total",gross-off+vat}});
            subtotal+=gross;discount+=off;tax+=vat;
        }
        return {{"items",rows},{"subtotal",subtotal},{"discount",discount},{"tax",tax},
            {"total",subtotal-discount+tax},{"customer",doc["customer"]},{"address",doc["address"]},
            {"notes",doc["notes"]},{"template",doc["template"]},{"title",doc["title"]},{"date",doc["date"]},{"due",doc["due"]}};
    }
    QString paperHtml(const Obj &doc,QString state,bool narrow=false) const {
        auto esc=[](QString s){return s.toHtmlEscaped().replace("\n","<br>");};
        const auto layout=text(doc,"template");
        const bool invoice=doc.contains("template"),ledger=layout=="Ledger",minimal=layout=="Minimal";
        auto row=[&](QString key,QString value,bool strong=false){
            auto wrap=[&](QString v){return strong?"<b>"+v+"</b>":v;};
            QString bg=strong&&invoice&&!minimal?(ledger?" bgcolor='#e5efe9'":" bgcolor='#ffda55'"):"";
            return "<tr><td"+bg+">"+wrap(key)+"</td><td"+bg+" align='right' valign='bottom'>"+wrap(esc(value))+"</td></tr>";
        };
        QString html="<div style='color:#21231e;font-size:"+QString(narrow?"12":"14")+"px;"+(ledger?"font-family:Georgia;":"")+"'>"
            "<p align='center' style='color:#6c5712'><b>"+esc(state.toUpper())+"</b></p>"
            "<h2 align='center'>"+esc(doc["merchant"].toString(str("name")))+"</h2>";
        if(doc.contains("studioRows")){
            html+="<table width='100%' cellspacing='0' cellpadding='4'>";
            for(QJsonValue field:doc["studioRows"].toArray())
                html+=row(esc(field["label"].toString()),field["value"].toString(),field["key"]=="net");
            return html+"</table></div>";
        }
        auto heading=text(doc,"title");
        if(heading.isEmpty())heading=invoice?"Invoice":"Receipt";
        if(!text(doc,"reference").isEmpty())heading+=" · "+text(doc,"reference");
        html+="<p align='center'><b>"+esc(heading)+"</b></p>";
        auto when=text(doc,"date");
        if(!text(doc,"due").isEmpty())when+="   /   Due "+text(doc,"due");
        if(when.isEmpty()&&!text(doc,"created_at").isEmpty())when=date(text(doc,"created_at"));
        if(!when.isEmpty())html+="<p>"+(invoice?QString("Issued "):QString())+esc(when)+"</p>";
        for(QString key:{"customer","address","cashier"})
            if(!text(doc,key).isEmpty())html+=(invoice&&key=="customer"?QString("Bill to · "):QString())+esc(text(doc,key))+"<br>";
        auto details=doc["details"].toObject();
        for(QString key:{"mobile","address","gstin"})
            if(!text(details,key).isEmpty())html+=(key=="gstin"?QString("GSTIN · "):QString())+esc(text(details,key))+"<br>";
        if(!text(doc,"replacementFor").isEmpty())html+="Exchange · "+esc(text(doc,"replacementFor"))+"<br>";
        html+="<hr><table width='100%' cellspacing='0' cellpadding='4'>";
        html+=row("Item","INR",true);
        for(QJsonValue item:doc["items"].toArray()){
            QString units=number(item["qty"].toDouble());
            if(item["price"].isDouble())units+=" × "+money(item["price"].toDouble());
            else units="Qty "+units;
            if(item["offRate"].toDouble()>0)units+=" · "+number(item["offRate"].toDouble())+"% off";
            if(item["taxRate"].isDouble())units+=" · "+number(item["taxRate"].toDouble())+"% tax";
            html+=row(esc(item["name"].toString())+"<br><small>"+esc(units)+"</small>",money(item["total"].toDouble()));
        }
        html+="</table><hr><table width='100%' cellspacing='0' cellpadding='4'>";
        if(!invoice&&doc["channel"]=="Retail POS"){
            for(auto pair:checkoutTotals(doc))html+=row(esc(pair.first),money(pair.second),pair.first=="Total");
        }else{
            if(doc["subtotal"].isDouble())html+=row("Subtotal",money(doc["subtotal"].toDouble()));
            if(doc["discount"].toDouble()>0)html+=row("Discount","−"+money(doc["discount"].toDouble()));
            html+=row("Tax",money(doc["tax"].toDouble()));
            html+=row("Total",money(doc["total"].toDouble()),true);
        }
        for(QJsonValue pay:doc["payments"].toArray()){
            auto method=esc(pay["method"].toString());
            auto ref=pay["ref"].toString();
            if(!ref.isEmpty())method+="<br><small>"+esc(ref)+"</small>";
            html+=row(method,money(pay["amount"].toDouble()));
        }
        double credited=0;
        for(QJsonValue note:doc["credits"].toArray()){
            credited+=note["total"].toDouble();
            html+=row("Credit "+esc(note["reference"].toString()),"−"+money(note["total"].toDouble()));
        }
        if(credited)html+=row("After credits",money(doc["total"].toDouble()-credited),true);
        html+="</table><hr>";
        // A collector QR belongs only to an unpaid checkout. A completed
        // receipt can carry its lookup code, never another payment request.
        if(state=="Unpaid preview"&&!doc.contains("reference")&&doc["channel"]=="Retail POS"){
            auto amount=upiPortion(doc["payments"].toArray());
            auto tenant=doc["seller"].toObject();
            auto qr=embeddedQr(upiUri(tenant,amount),narrow?140:180);
            if(!qr.isEmpty())html+="<p align='center'><b>Scan to pay "+esc(money(amount))+" via UPI</b><br>"+
                esc(tenant.value("brand")["upi"].toString())+"</p>"+qr;
            else if(amount>0)html+="<p>UPI QR unavailable. Check the merchant UPI ID.</p>";
        }else if(details["qr"].toBool()&&!text(doc,"receiptCode").isEmpty()){
            html+="<p align='center'>Receipt lookup</p>"+embeddedQr(text(doc,"receiptCode"),narrow?146:180);
        }
        for(QString k:{"notes","footer"})if(!text(doc,k).isEmpty())html+="<p>"+esc(text(doc,k))+"</p>";
        return html+"</div>";
    }
    static QTextBrowser *paperBrowser(){
        auto *view=new QTextBrowser;
        view->setAccessibleName("Document contents");
        view->setOpenLinks(false);view->setOpenExternalLinks(false);
        view->setStyleSheet("background:#fffefa;color:#20211e;border:1px solid #b7b7ab;padding:12px");
        view->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
        view->setWordWrapMode(QTextOption::WrapAtWordBoundaryOrAnywhere);
        return view;
    }
    // Keep the preview outside the editor's scroll area, so scrolling an
    // invoice or changing a receipt field never scrolls the paper off screen.
    void clearPaperPane(){
        if(!paperPane)return;
        paperPane->hide();
        workArea->removeWidget(paperPane);
        paperPane->deleteLater();paperPane=nullptr;
        workArea->setDirection(QBoxLayout::LeftToRight);
    }
    void fitPaperPane(){
        if(!paperPane)return;
        const bool side=width()>=(sidebar?1050:820);
        workArea->setDirection(side?QBoxLayout::LeftToRight:QBoxLayout::TopToBottom);
        const int w=qBound(305,width()/(sidebar?3:2),565);
        const int h=qBound(132,height()/3,285);
        paperPane->setMinimumSize(side?w:0,side?0:h);
        paperPane->setMaximumSize(side?w:QWIDGETSIZE_MAX,side?QWIDGETSIZE_MAX:h);
    }
    QTextBrowser *sidePaper(QString id,QString caption){
        clearPaperPane();
        paperPane=new QFrame(this);
        paperPane->setObjectName("previewPane");
        auto *column=new QVBoxLayout(paperPane);
        column->setContentsMargins(12,14,12,14);
        label(column,caption,"brand");
        auto *paper=paperBrowser();
        paper->setObjectName(id);paper->setAccessibleName(caption);
        paper->setSizePolicy(QSizePolicy::Ignored,QSizePolicy::Ignored);
        column->addWidget(paper,1);
        workArea->addWidget(paperPane);fitPaperPane();
        paperPane->show();
        return paper;
    }
    Obj savedInvoice(const Obj &bill) const {
        auto doc=bill["document"].toObject();
        auto summary=invoiceQuote(doc,doc["couponPercent"].toDouble());
        summary["reference"]=bill["reference"];summary["total"]=bill["total"];
        return summary;
    }
    void savePaper(Obj doc,QString state,QString size){
        QBuffer file;
        if(!file.open(QIODevice::WriteOnly)){notice("Cannot prepare PDF.");return;}
        {
            QPdfWriter pdf(&file);
            pdf.setResolution(96);
            pdf.setCreator(BM_APP_NAME);
            if(size=="A4")pdf.setPageSize(QPageSize(QPageSize::A4));
            else pdf.setPageSize(QPageSize(QSizeF(size=="58mm"?58:80,210),QPageSize::Millimeter));
            pdf.setPageMargins(QMarginsF(3,5,3,5),QPageLayout::Millimeter);
            QTextDocument content;
            // Set an explicit printable area. QTextDocument's automatic
            // print margins would consume most of a 58 mm roll.
            content.documentLayout()->setPaintDevice(&pdf);
            content.setPageSize(QSizeF(pdf.width(),pdf.height()));
            content.setDocumentMargin(0);
            content.setDefaultFont(qApp->font());
            content.setHtml(paperHtml(doc,state,size=="58mm"));
            content.print(&pdf);
        }
        saveExport(doc["reference"].toString("preview")+"-"+size,"pdf",file.data());
    }
    void previewDocument(Obj doc,QString state,QString paper="80mm"){
        auto *sheet=new QDialog(this);
        sheet->setWindowTitle("Document preview");sheet->setObjectName("paperPreview");
        sheet->setAttribute(Qt::WA_DeleteOnClose);
        sheet->setStyleSheet("QDialog#paperPreview{background:"+QString(dark()?"#1b1c19":"#f4f3ed")+"}");
        auto *frame=new QVBoxLayout(sheet);frame->setContentsMargins(14,16,14,14);
        label(frame,"Print preview","brand");
        auto *widths=new QComboBox;
        widths->setAccessibleName("Preview paper size");widths->addItems({"58mm","80mm","A4"});
        widths->setCurrentText(paper);frame->addWidget(widths);
        auto *paperView=paperBrowser();
        paperView->setObjectName("documentPaper");
        auto *paperRow=row(frame);paperRow->addStretch();paperRow->addWidget(paperView,100);paperRow->addStretch();
        auto update=[=](QString size){
            paperView->setMaximumWidth(size=="58mm"?268:size=="80mm"?365:640);
            paperView->setHtml(paperHtml(doc,state,size=="58mm"));
        };
        connect(widths,&QComboBox::currentTextChanged,sheet,update);update(paper);
        if(state.contains("draft",Qt::CaseInsensitive)||state.contains("unpaid",Qt::CaseInsensitive))
            label(frame,"Preview only. No payment or invoice number has been issued.","muted");
        button(frame,"Save preview PDF",[=]{savePaper(doc,state,widths->currentText());});
        auto *back=button(frame,"Close preview",[sheet]{sheet->accept();},"primary");
        back->setDefault(true);
        sheet->resize(qMin(670,qMax(275,width()-22)),qMin(770,qMax(340,height()-32)));
        sheet->open();
    }
