    QStringList screens() const {
        QStringList entries;
        for(QJsonValue core:packages)
            for(auto id:strings(core["screens"]))
                if(titles.contains(id)&&!entries.contains(id))entries<<id;
        if(entries.contains("checkin")||entries.contains("sale")||entries.contains("pack"))entries<<"scanner";
        entries<<"plan";
        if(owner())entries<<"setup";
        return entries;
    }
    int railWidth() const {
        return width()<=970?180:width()<=1180?196:width()>=1500?246:225;
    }
    void workspaceMargins(){
        int gap=width()<=760?16:width()<=1180?19:qBound(22,qRound(width()*0.024),40);
        body->setContentsMargins(gap,width()<=760?21:width()<=1180?24:width()>=1500?36:(page=="home"?23:30),width()>=1180&&page=="home"?gap-9:gap,width()>=1200?16:26);
    }
    void updateBreadcrumb(){
        if(!breadcrumb)return;
        const bool visible=width()>760&&!railCollapsed;
        breadcrumb->setVisible(visible);
        if(!visible)return;
        auto location=titles[page].toHtmlEscaped();
        auto prefix=width()>=900?QString("| &nbsp; &nbsp; Workspace &nbsp; &nbsp; › &nbsp; &nbsp; "):QString();
        breadcrumb->setText(prefix+"<b>"+location+"</b>");
    }
    void showPage(QString key) {
        auto entries=screens();
        if(key.isEmpty() && !entries.contains("home")){
            if(str("role")=="gate")key="scanner";
            else if(str("role")=="floor")key="scanner";
            else if(entries.contains("inventory"))key="inventory";
        }
        if(key!="inventory")pickedStock.clear();
        page=entries.contains(key)?key:entries.contains("home")?"home":entries.first();
        if(page!="receipts"&&historyLoaded.isValid()){forgetHistory();reportDays=7;}
        notice(feedback);feedback.clear();
        auto *line=reset(false);
        auto *rail=new QFrame;rail->setObjectName("side");
        auto *navigation=new QScrollArea;
        navigation->setWidgetResizable(true);
        navigation->setFrameShape(QFrame::NoFrame);
        navigation->setFixedWidth(railWidth());
        navigation->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
        navigation->setWidget(rail);sidebar=navigation;
        navigation->setVerticalScrollBarPolicy(Qt::ScrollBarAsNeeded);
        auto *v=new QVBoxLayout(rail);int gutter=width()<=1180?12:15;v->setContentsMargins(gutter,21,gutter,16);v->setSpacing(0);
        line->addWidget(navigation);
        auto *mark=row(v);mark->addSpacing(9);brand(mark);mark->addStretch();v->addSpacing(24);
        auto *tenant=button(v,fontMetrics().elidedText(str("name"),Qt::ElideRight,railWidth()-95)+"\n"+str("roleLabel"),[this]{showPage("plan");});
        QPixmap tile(34,34);tile.fill(QColor("#ff563c"));{
            QPainter brush(&tile);glyph("store").paint(&brush,8,8,18,18);
        }
        tenant->setIcon(QIcon(tile));tenant->setIconSize(QSize(34,34));tenant->setFixedHeight(57);
        tenant->setStyleSheet("font-size:12px;text-align:left;padding:11px 10px;");tenant->setToolTip(str("name"));
        auto nav=[&](QString entry){
            if(!entries.contains(entry))return;
            auto *b=button(v,titles[entry],[=]{showPage(entry);},entry==page?"active":"nav");
            b->setIcon(glyph(entry=="plan"?"store":entry));b->setIconSize(QSize(17,17));b->setFixedHeight(39);
        };
        v->addSpacing(24);label(v,"WORKSPACE","eyebrow");v->addSpacing(10);
        for(QString id:{"home","sale","inventory","orders","events","customers"})nav(id);
        v->addSpacing(24);label(v,"TOOLS","eyebrow");v->addSpacing(10);
        for(QString id:{"bookings","bills","receipts","studio","scanner"})nav(id);
        v->addStretch();v->addSpacing(12);
        if(owner()&&str("storage")=="cloud"&&entries.contains("settings")){
            auto *staff=button(v,"Add staff",[this]{staffForm();},"nav");
            staff->setIcon(glyph("customers"));staff->setFixedHeight(39);
        }
        nav("plan");
        nav("settings");v->addSpacing(14);
        auto *divider=new QFrame;divider->setFixedHeight(1);
        divider->setStyleSheet(dark()?"background:#b7beb1":"background:#24251e");v->addWidget(divider);v->addSpacing(15);
        auto *person=row(v);person->addSpacing(6);
        QString initials;
        for(const auto &part:str("operator").split(' ',Qt::SkipEmptyParts))initials+=part.left(1).toUpper();
        auto *initial=label(person,initials.left(2));initial->setAlignment(Qt::AlignCenter);
        initial->setFixedSize(34,34);initial->setStyleSheet("border-radius:17px;background:#e9dfd4;color:#633922;font-weight:700");
        auto *identity=new QVBoxLayout;person->addLayout(identity,1);identity->setSpacing(1);
        label(identity,str("operator"))->setStyleSheet("font-weight:700");
        label(identity,str("roleLabel"),"muted")->setStyleSheet("font-size:11px");
        auto *main=new QWidget;line->addWidget(main,1);
        auto *canvas=new QVBoxLayout(main);canvas->setContentsMargins(0,0,0,0);canvas->setSpacing(0);
        auto *bar=new QFrame;bar->setObjectName("top");bar->setFixedHeight(63);canvas->addWidget(bar);
        auto *head=new QHBoxLayout(bar);head->setContentsMargins(width()<=760?10:25,0,width()<=760?10:25,0);
        auto *toggle=button(head,"",[this]{
            railCollapsed=!railCollapsed;
            sidebar->setVisible(!railCollapsed&&width()>760);
            menu->setVisible(railCollapsed||width()<=760);
            updateBreadcrumb();
        },"flat");
        toggle->setIcon(glyph("panel"));toggle->setFixedWidth(29);
        toggle->setAccessibleName("Toggle sidebar");toggle->setToolTip("Toggle sidebar");
        panelToggle=toggle;toggle->setVisible(width()>760);
        menu=new QComboBox;menu->setAccessibleName("Workspace navigation");
        for(auto entry:entries)menu->addItem(titles[entry],entry);
        menu->setMinimumContentsLength(6);menu->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        menu->setCurrentIndex(entries.indexOf(page));head->addWidget(menu);menu->setSizePolicy(QSizePolicy::Expanding,QSizePolicy::Fixed);
        connect(menu,&QComboBox::activated,this,[this](int i){
            if(waiting)return;
            auto key=menu->itemData(i).toString();if(key=="setup")step=resumeStep();showPage(key);
        });
        sidebar->setVisible(width()>760&&!railCollapsed);menu->setVisible(width()<=760||railCollapsed);
        {
            auto *caption=label(head,"","muted");
            caption->setTextFormat(Qt::RichText);
            caption->setAlignment(Qt::AlignLeft|Qt::AlignVCenter);
            caption->setSizePolicy(QSizePolicy::Ignored,QSizePolicy::Preferred);
            head->setStretchFactor(caption,1);
            breadcrumb=caption;updateBreadcrumb();
            auto *search=new QLineEdit(bar);search->setPlaceholderText("Search anything...");search->setFixedWidth(195);
            search->setStyleSheet("padding:4px 7px;font-size:12px");
            auto *keyHint=new QLabel(QKeySequence("Ctrl+K").toString(QKeySequence::NativeText),search);
            keyHint->setAttribute(Qt::WA_TransparentForMouseEvents);
            keyHint->setStyleSheet("font-size:10px;border:1px solid #b7b7ab;border-radius:3px;padding:1px 3px");
            keyHint->adjustSize();keyHint->move(search->width()-keyHint->width()-8,6);
            connect(search,&QLineEdit::textChanged,keyHint,[=](const QString &s){keyHint->setVisible(s.isEmpty());});
            auto *quickFind=new QShortcut(QKeySequence("Ctrl+K"),bar);
            connect(quickFind,&QShortcut::activated,search,[=]{if(!waiting&&search->isVisible()){search->setFocus();search->selectAll();}});
            search->setToolTip("Search workspace (Ctrl+K)");
            searchBar=search;
            search->addAction(glyph("search"),QLineEdit::LeadingPosition);head->addWidget(search);search->setVisible(width()>760);
            connect(search,&QLineEdit::returnPressed,this,[=]{if(!waiting)globalSearch(search->text());});
        }
        auto tool=[&](QString name,QString title,Action fn){
            auto *b=button(head,"",fn,"flat");b->setIcon(glyph(name));b->setAccessibleName(title);b->setToolTip(title);b->setFixedWidth(30);
        };
        tool("refresh","Refresh",[this]{sync();});
        tool("theme","Toggle color theme",[this]{settings.setValue("dark",!dark());theme();showPage(page);});
        tool("alerts","Notifications",[this]{alerts();});
        tool("logout","Sign out",[this]{
            saveSession({});resumeGrant.clear();rememberDevice=false;
            api("/logout",{{"logout",true}},[](QJsonValue){});
        });
        section=new QScrollArea;section->setWidgetResizable(true);
        section->setFrameShape(QFrame::NoFrame);
        section->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
        canvas->addWidget(section,1);
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
        QScroller::grabGesture(section->viewport(),QScroller::TouchGesture);
#endif
        auto *content=new QWidget;
        body=new QVBoxLayout(content);body->setSpacing(page=="home"?18:17);
        body->setSizeConstraint(QLayout::SetMinAndMaxSize);
        workspaceMargins();
        if(str("license")=="two-days"||str("license")=="last-day"){
            auto *warn=card(body);
            auto *r=width()<600?static_cast<QBoxLayout*>(warn):row(warn);
            label(r,(str("license")=="last-day"?"Last day of your license":"Your license ends within two days")+QString("  ·  ")+date(str("expires")));
            if(owner()&&page!="plan")button(r,"Review renewal",[this]{showPage("plan");},"primary");
        }
        const bool stackHeading=width()<1050||(page=="inventory"&&width()<1750);
        auto *heading=stackHeading?static_cast<QBoxLayout*>(body):row(body);
        auto *copy=new QVBoxLayout;copy->setSpacing(1);heading->addLayout(copy,stackHeading?0:1);
        auto *titleLine=row(copy);
        auto *title=label(titleLine,page=="home"?"Business overview":titles[page],"title");
        if(page=="home"&&width()>=1230&&!disconnected&&str("storage")=="cloud"){
            auto *live=label(titleLine,"•  Live");live->setFixedHeight(21);live->setWordWrap(false);
            live->setStyleSheet("font-size:10px;border-radius:10px;padding:3px 7px;background:#eaf4e5;color:#246344");
        }
        titleLine->addStretch();
        int titleSize=width()<=950?42:qBound(40,qRound(width()*0.043),68);
        title->setStyleSheet("font-size:"+number(titleSize)+"px;letter-spacing:-1.2px");
        QMap<QString,QString> subs{{"home","A real-time snapshot of your commerce operations."},{"inventory","Manage product pricing, stock levels and barcode labels."},{"receipts","Sales, cashier performance and register reconciliation."},{"settings","Manage your workspace preferences and team."},{"sale","F2 search · F4 scan · F8 checkout"}};
        if(subs.contains(page)){
            auto *subtitle=label(copy,subs[page],"muted");
            if(!stackHeading && (page=="home"||page=="inventory")){
                subtitle->setStyleSheet("font-size:13px");
                copy->addSpacing(page=="home"?6:7);
            }
        }
        actions=row(heading);
        if(page=="home")overview();
        else if(page=="plan")plans();
        else if(page=="setup")setup();
        else if(page=="putAway"||page=="receive")stock();
        else if(page=="sale")sale();
        else if(page=="inventory")inventory();
        else if(page=="checkin"||page=="pack")scan();
        else if(page=="google")google();
        else if(page=="settings"||page=="studio"||page=="scanner"||page=="bookings"||page=="bills")toolsPage();
        else records();
        body->addStretch();
        auto *footer=row(body);
        auto *state=label(footer,str("storage")=="local"?(disconnected?"Offline · Device storage":"Device storage"):disconnected?"Offline · Saved on device":"Connected","muted");
        state->setStyleSheet(disconnected?"font-size:11px;color:#af6015":dark()?"font-size:11px;color:#b5d9ac":"font-size:11px;color:#287344");
        footer->addStretch();
        if(width()>=600){
            QString now=text(data,"syncedAt");
            label(footer,now.isEmpty()||str("storage")=="local"?"Lenlu BM workspace":"Last sync · "+date(now),"muted");
            footer->addStretch();
        }
        auto *lockup=new QFrame;lockup->setObjectName("publisher");
        lockup->setStyleSheet("QFrame#publisher{background:white;border:1px solid #cfd8e8;border-radius:3px}");
        auto *credit=new QHBoxLayout(lockup);credit->setContentsMargins(11,8,11,8);credit->setSpacing(12);
        if(width()>=1200){
            auto *partner=label(credit,"Lenlu BM (Bill Mark)\nA digital product by");
            partner->setStyleSheet("font-size:12px;font-weight:600;color:#111c38");
        }
        auto *brandMark=new QLabel;brandMark->setPixmap(QIcon(":/brand/lenlu-groups-lockup.svg").pixmap(width()>=1200?104:78,width()>=1200?36:29));
        credit->addWidget(brandMark);footer->addWidget(lockup);
        section->setWidget(content);
        scroll->setWidget(shell->parentWidget());
    }
#include "overview.h"
#include "inventory.h"
    int resumeStep() const {
        const int next=settings.value("setup/"+profile,0).toInt();
        if(next>=0 && next<steps.size())return next;
        auto skipped=settings.value("skipped/"+profile).toStringList();
        for(int i=0;i<steps.size();++i)if(skipped.contains(steps[i]))return i;
        return 0;
    }
    void setupLink(QBoxLayout *box){
        bool unfinished=settings.value("setup/"+profile,0).toInt()<steps.size() ||
            !settings.value("skipped/"+profile).toStringList().isEmpty();
        button(box,unfinished?"Resume business setup":"Business setup",[this]{step=resumeStep();showPage("setup");});
    }
    void setup(){
        if(step>=steps.size())step=0;
        QString key=steps[step];
        QStringList labels{"Business name","Business address","Receipt footer","Tax registration number","Merchant UPI ID"};
        auto *box=card(body,"Step "+QString::number(step+1)+" of "+number(steps.size()));
        auto *value=field(box,labels[step],str(key));value->setMaxLength(step==0?80:180);
        label(box,"Saving changes this field for the business. Skip keeps its current value.","muted");
        auto advance=[=](QString action){
            Obj payload{{"field",key},{"action",action}};
            if(action=="save"){
                auto input=value->text().trimmed();
                if(input.isEmpty()){notice("Enter a value or choose Skip.");return;}
                payload["value"]=input;
            }
            api("/native/setup",payload,[=](QJsonValue result){
                if(action=="save")account[key]=payload["value"];
                auto progress=result["setup"].toObject();
                if(progress.isEmpty()){notice("Update the workspace server to synchronize setup.");return;}
                account["setup"]=progress;restoreSetup(progress);
                if(str("storage")!="local")lastManifest["setup"]=progress;
                step=settings.value("setup/"+profile).toInt();
                page=action=="defer" || step>=steps.size()?"home":"setup";
                if(action=="save"&&str("storage")!="local")sync(); // Reload canonical values before another editor can save the brand.
                else showPage(page);
            });
        };
        button(box,"Save and continue",[=]{advance("save");},"primary");
        auto *buttons=row(box);
        button(buttons,"Skip",[=]{advance("skip");});
        button(buttons,"Set up later",[=]{advance("defer");});
    }
    void plans(){
        auto *box=card(body,str("plan")+" plan");
        label(box,str("expires").isEmpty()?"No scheduled expiry":"License ends "+date(str("expires")));
        for(QJsonValue core:packages)label(box,core["title"].toString()+"   ·   Installed","muted");
        auto limits=account["limits"].toObject();
        for(auto key:limits.keys())if(limits[key].isDouble())label(box,key+"   ·   "+number(limits[key].toDouble())+" included");
        button(box,"Account security",[this]{accountSecurity();});
        label(box,number(pendingSales().size()+pendingEdits().size()+pendingGates().size()+pendingPacks().size())+" pending changes","muted");
#ifdef BM_OGD_DESKTOP
        button(box,"Desktop license",[this]{Ogd::desktop().activate(this);});
#endif
        button(box,"Check for updates",[this]{
            feedback="Checked workspace access and available packages.";
#ifdef BM_LOCAL_STAGE
            feedback="Local Test " BM_VERSION " · Public app updates are disabled. Checking packages.";
#elif defined(BM_OGD_DESKTOP)
            Ogd::desktop().checkUpdates(this);
#elif !defined(BM_INTEGRATION_TEST)
            checkPreview(this);
#endif
            sync();
        });
        for(QJsonValue entry:readyPackages){
            auto id=entry["id"].toString();
            button(box,"Install "+id,[=]{
                auto key="installed/"+profile;
                auto accepted=settings.value(key).toStringList();
                if(!accepted.contains(id))accepted<<id;
                settings.setValue(key,accepted);sync();
            },"primary");
        }
        if(owner()){
            setupLink(box);
            if(str("storage")=="sheets")pairWorkspace(card(body,"Workspace spreadsheet"));
            if(str("storage")=="local")return;
            for(QJsonValue req:account["requests"].toArray())
                label(box,req["request"].toString()+" · "+req["status"].toString(),"muted");
            auto *request=card(body,"Change your plan");
            label(request,"Request an add-on or plan change. Check for updates after approval, then choose Install.","muted");
            auto *choice=new QComboBox;
            choice->addItems({"Renew license","Change plan","Upgrade plan","Downgrade plan","Remove add-on","Retail & billing","Online orders","Events & ticketing","Google Workspace","Other add-on"});
            request->addWidget(choice);
            auto *details=field(request,"Additional details",{},"Plan, features or quantities");
            button(request,"Send request",[=]{
                QString info=choice->currentText();
                if(!details->text().trimmed().isEmpty())info+=" · "+details->text().trimmed();
                api("/native/request",{{"request",info}},[this](QJsonValue){
                    feedback="Request sent. Your current plan is unchanged.";showPage("plan");
                });
            },"primary");
        }
        button(body,settings.value("dark",false).toBool()?"Use light theme":"Use dark theme",[this]{
            settings.setValue("dark",!settings.value("dark",false).toBool());theme();showPage("plan");
        });
        label(body,"Lenlu BM  " BM_VERSION "   ·   Lenlu Groups","muted");
    }
    void pairWorkspace(QBoxLayout *box){
        if(account["paired"].toBool()){
            label(box,"Connected · Staff share this business spreadsheet. Changes sync after reconnecting.","muted");return;
        }
        if(!owner()){label(box,"Ask the owner to pair Google Sheets.");return;}
        if(!screens().contains("google")){label(box,"Request or install Google Workspace to pair a sheet.");return;}
        label(box,"Use a new private sheet. Run setupWorkspace in the Lenlu BM Apps Script, then deploy it as the sheet owner.","muted");
        button(box,"Open connector instructions",[]{
            QDesktopServices::openUrl(QUrl("https://github.com/lenluarun/saas1/blob/feature/native-workspace/native/WORKSPACE.md"));
        });
        auto *url=field(box,"Apps Script URL",{},"https://script.google.com/macros/s/…/exec");
        auto *secret=field(box,"Pairing key");secret->setEchoMode(QLineEdit::Password);secret->setMaxLength(64);
        button(box,"Pair spreadsheet",[=]{
            auto key=secret->text().trimmed();secret->clear();
            api("/native/sheets",{{"url",url->text().trimmed()},{"key",key}},[this](QJsonValue){
                feedback="Spreadsheet connected.";sync();
            });
        },"primary");
    }
    void google(){
        if(str("storage")=="sheets"){pairWorkspace(card(body,"Workspace spreadsheet"));return;}
        if(str("storage")=="local"||str("storage")=="cloud"){
            if(!owner()||!screens().contains("google"))return;
            auto *transfer=card(body,"Google Workspace");
            label(transfer,"Transfers are off by default. Export a copy to a new tab in a private spreadsheet. The app asks for your approval each time.","muted");
            if(screens().contains("inventory"))button(transfer,"Export inventory to Sheets",[this]{exportProducts(true);});
            if(screens().contains("bills"))button(transfer,"Export bills to Sheets",[this]{
                if(disconnected){notice("Reconnect before exporting.");return;}
                api("/studio/bills",{},[this](QJsonValue rows){exportBillList(rows.toArray(),true);});
            });
            label(transfer,"Use the Lenlu BM export script in an empty private spreadsheet. Run setupExports and deploy it as the owner. Keep the export key private.","muted");
            return;
        }
        auto *box=card(body,"Connected accounts");
        api("/workspace",{},[=](QJsonValue result){
            auto limit=result["limit"];
            label(box,limit.isNull()?"No account limit":number(limit.toDouble())+" Google accounts allowed","muted");
            for(QJsonValue a:result["accounts"].toArray()){
                QString state=!a["allowed"].toBool()?"Paused":a["active"].toBool()?"Connected":"Pending";
                label(box,a["label"].toString()+"   ·   "+state);
                if(a["synced"].isString())label(box,"Last sync "+date(a["synced"].toString()),"muted");
                button(box,"Disconnect account",[=]{
                    auto *pane=reset(true);label(pane,a["label"].toString(),"brand");
                    label(pane,"Disconnecting keeps existing Drive files. Check in-flight deliveries before retrying.");
                    auto *password=secretField(pane,"Confirm your password");
                    button(pane,"Confirm disconnect",[=]{
                        Obj payload{{"action","disconnect"},{"accountId",a["id"]},{"password",password->text()}};
                        password->clear();
                        api("/workspace",payload,[this](QJsonValue){showPage("google");});
                    },"primary");
                    finishForm(pane,"Cancel");
                });
            }
            if(result["accounts"].toArray().isEmpty())label(box,"No Google accounts connected.");
            if(limit.isNull() || limit.toInt()>result["accounts"].toArray().size())googleSetup(box);
        });
    }
#include "exports.h"
    bool showDeleted=false;
    void records(){
        if(page=="receipts"&&reportHeader())return;
        auto *box=card(body);
        auto *search=field(box,"Search",{},"Filter records");
        auto *list=new QListWidget;list->setWordWrap(true);list->setMinimumHeight(340);box->addWidget(list);
        list->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
        list->setResizeMode(QListView::Adjust);
        list->setStyleSheet("QListWidget{padding:0} QListWidget::item{padding:6px}");
        if(page=="receipts")button(actions,"Export CSV",[=]{exportSales(list);});
        auto items=page=="receipts"?reportSales():data[page].toArray();
        auto staff=teamIndex();
        bool deleted=page=="events"&&showDeleted&&screens().contains("bookings");
        if(page=="events"&&screens().contains("bookings"))
            button(box,deleted?"Active events":"Deleted events",[=]{showDeleted=!deleted;showPage("events");});
        for(QJsonValue v:items){
            Obj o=v.toObject();
            QString title,detail;
            if(page=="receipts"){
                if(!inReport(o,staff))continue;
                title=text(o,"reference")+"   ·   "+money(netTotal(o));
                detail=businessTime(text(o,"created_at")).toString("dd MMM HH:mm")+" IST   ·   "+text(o,"cashier")+"   ·   "+text(o,"customer")+"   ·   "+text(o,"status")+"   ·   "+text(o,"channel");
            }else if(page=="customers"){
                title=text(o,"name")+"   ·   "+text(o,"phone");
                detail=number(o["points"].toDouble())+" points   ·   Store credit "+money(o["wallet"].toDouble());
            }else if(page=="orders"){
                title=text(o,"reference")+"   ·   "+text(o,"status");
                detail=text(o,"tracking")+"   ·   "+text(o,"customer");
            }else{
                if(o["deleted_at"].isString()!=deleted)continue;
                title=text(o,"name");detail=date(text(o,"starts_at"))+"   ·   "+text(o,"venue");
            }
            if(width()<550){title.replace("   ·   ","\n");detail.replace("   ·   ","\n");}
            auto *item=new QListWidgetItem(title+"\n"+detail,list);
            item->setData(Qt::UserRole,o);
        }
        if(!list->count())list->addItem("No records yet.");
        else button(box,page=="receipts"?"View receipt":page=="events"?"View event":
                    page=="customers"?"View customer":"View order",[=]{
            if(!list->currentItem()||list->currentItem()->isHidden()){notice("Select a record first.");return;}
            auto item=list->currentItem()->data(Qt::UserRole).value<Obj>();
            if(page=="receipts")receipt(item);
            else if(page=="events")eventPass(item);
            else recordDetails(item);
        });
        list->setContextMenuPolicy(Qt::CustomContextMenu);
        connect(list,&QListWidget::customContextMenuRequested,list,[=](QPoint pos){
            auto *item=pos.x()<0?list->currentItem():list->itemAt(pos);
            if(waiting||!item||item->isHidden())return;
            auto record=item->data(Qt::UserRole).value<Obj>();
            if(record.isEmpty())return;
            list->setCurrentItem(item);
            auto *choices=new QMenu(list);
            choices->setAttribute(Qt::WA_DeleteOnClose);
            choices->addAction("Open",[=]{
                if(waiting||!list->isVisible())return;
                if(page=="receipts")receipt(record);
                else if(page=="events")eventPass(record);
                else recordDetails(record);
            });
            if(page=="receipts")choices->addAction("Preview receipt",[=]{
                if(!waiting&&list->isVisible())previewDocument(record,text(record,"status"));
            });
            auto value=record["reference"].toString(text(record,"name"));
            choices->addAction(record.contains("reference")?"Copy reference":"Copy name",[=]{
                if(!waiting&&list->isVisible())QApplication::clipboard()->setText(value);
            });
            choices->popup(list->viewport()->mapToGlobal(pos.x()<0?list->visualItemRect(item).center():pos));
        });
        connect(search,&QLineEdit::textChanged,list,[=](QString term){
            for(int i=0;i<list->count();i++)list->item(i)->setHidden(!list->item(i)->text().contains(term,Qt::CaseInsensitive));
        });
        if(page=="events")button(box,"Gate scanner",[this]{showPage("checkin");});
        if(page=="orders")button(box,"Pack an order",[this]{showPage("pack");},"primary");
        for(QJsonValue core:packages)
            for(QJsonValue form:core["forms"].toArray())
                if(form["parent"]==page)button(box,form["title"].toString(),[=]{packageForm(form.toObject());});
    }

#include "camera.h"
#include "codes.h"
#include "documentpreview.h"
#include "forms.h"
#include "transactions.h"
#include "account.h"

    void action(QString kind,Obj input,QString id,QString success){
        if(kind=="putAway"&&str("storage")!="local"){sendEdit("/action/putAway",input,id,success);return;}
        api("/action/"+kind,{{"actor",str("actor")},{"tenant",str("tenant")},{"id",id},{"input",input}},[=](QJsonValue result){
            if(kind=="sale"||kind=="hold")clearSale();
            if(kind=="resume")cart=result["items"].toArray();
            feedback=success+" "+result["reference"].toString()+result["status"].toString();
            if(str("storage")=="local")showPage(page);
            else if(kind=="staff")sync();
            else refreshAfterWrite();
        });
    }
    QComboBox *productPicker(QBoxLayout *box){
        auto *search=field(box,"Find product",{},"Name, barcode or SKU");
        auto *picker=new QComboBox;picker->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        picker->setMinimumContentsLength(10);box->addWidget(picker);
        auto fill=[=](QString term){
            picker->clear();
            for(QJsonValue item:data["products"].toArray()){
                auto p=item.toObject();
                auto display=text(p,"name")+" · "+text(p,"sku")+" · "+qty(p);
                if((display+" "+text(p,"barcode")).contains(term.trimmed(),Qt::CaseInsensitive))
                    picker->addItem(display,QVariant::fromValue(p));
            }
        };
        fill({});connect(search,&QLineEdit::textChanged,picker,fill);
        if(page=="putAway"||page=="receive")cameraButton(box,search,[=](QString raw){
            auto p=exactProduct(raw);
            if(p.isEmpty()){notice("Product not found.");return;}
            search->clear();
            for(int i=0;i<picker->count();++i)if(picker->itemData(i).value<Obj>()["id"]==p["id"]){
                picker->setCurrentIndex(i);notice(text(p,"name")+" · "+qty(p));break;
            }
        });
        return picker;
    }
    QLineEdit *quantity(QBoxLayout *box){
        auto *input=field(box,"Quantity","1");input->setInputMethodHints(Qt::ImhFormattedNumbersOnly);return input;
    }
    void stock(){
        auto *box=card(body);
        auto *picker=productPicker(box);
        if(!productId.isEmpty()){
            for(int i=0;i<picker->count();++i)if(picker->itemData(i).value<Obj>()["id"]==productId){picker->setCurrentIndex(i);break;}
            productId.clear();
        }
        auto id=uuid();
        if(page=="receive"){
            auto *batch=field(box,"Batch or lot number");
            auto *expiry=field(box,"Expiry date (optional)",{},"YYYY-MM-DD");
            auto *count=quantity(box);
            button(box,"Receive stock",[=]{
                auto p=picker->currentData().value<Obj>();
                if(!expiry->text().isEmpty()&&!QDate::fromString(expiry->text(),Qt::ISODate).isValid()){
                    notice("Check the expiry date.");return;
                }
                action("receive",{{"product_id",p["id"]},{"quantity",count->text().toDouble()},
                    {"batch",batch->text()},{"expiry",expiry->text()}},id,"Stock received.");
            },"primary");return;
        }
        label(box,"Batch");
        auto *batch=new QComboBox;batch->setMinimumContentsLength(8);batch->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);box->addWidget(batch);
        auto *info=label(box,"Load batches for the selected product.","muted");
        auto batches=[=](QJsonValue result){
                batch->clear();QStringList history;
                for(QJsonValue item:result.toArray()){
                    auto lot=item.toObject();double left=lot["quantity"].toDouble();
                    if(lot["product_id"]!=picker->currentData().value<Obj>()["id"])continue;
                    for(QJsonValue b:lot["bins"].toArray()){
                        left-=b["quantity"].toDouble();
                        history<<text(lot,"batch")+" · "+b["location"].toString()+" · "+number(b["quantity"].toDouble());
                    }
                    if(left>0.0005)batch->addItem(text(lot,"batch")+" · "+number(left)+" pending",text(lot,"id"));
                    for(QJsonValue b:lot["bins"].toArray()){
                        batch->addItem(text(lot,"batch")+" · Move from "+b["location"].toString()+" · "+
                            number(b["quantity"].toDouble()),text(lot,"id"));
                        batch->setItemData(batch->count()-1,b["location"].toString(),Qt::UserRole+1);
                    }
                }
                if(!batch->count())history<<"No stock awaiting put away.";
                info->setText(history.isEmpty()?"No bins assigned yet":history.join("\n"));
        };
        batches(localLots());
        button(box,"Load batches",[=]{
            auto p=picker->currentData().value<Obj>();if(p.isEmpty()){notice("Choose a product.");return;}
            if(disconnected||!pendingEdits().isEmpty()){batches(localLots());return;}
            api("/lots/"+QUrl::toPercentEncoding(text(p,"id")),{},[=](QJsonValue rows){
                Arr lots;
                for(QJsonValue l:data["lots"].toArray())if(l["product_id"]!=p["id"])lots.append(l);
                for(QJsonValue l:rows.toArray())lots.append(l);
                data["lots"]=lots;batches(localLots());
            });
        });
        connect(picker,&QComboBox::currentIndexChanged,batch,[=]{batches(localLots());});
        auto *bin=field(box,"Shelf or bin",{},"Aisle 2 · B4");bin->setMaxLength(60);
        auto *count=quantity(box);
        button(box,"Put away",[=]{
            if(batch->currentIndex()<0){notice("Load and choose a batch first.");return;}
            Obj input{{"product_id",picker->currentData().value<Obj>()["id"]},
             {"lot",batch->currentData().toString()},{"location",bin->text()},{"quantity",count->text().toDouble()}};
            auto from=batch->currentData(Qt::UserRole+1).toString();
            if(!from.isEmpty())input["from"]=from;
            action("putAway",input,id,"Stock location saved.");
        },"primary");
    }
#include "register.h"
    void scan(){
        const bool pack=page=="pack";
        auto *box=card(body);
        if(pack && !restorePacking()){
            label(box,"Cannot read the pending item. Sign in again with the original account and check storage before packing.");
            return;
        }
        auto *first=field(box,pack?"Order tracking number":"Gate");
        auto *second=field(box,pack?"Product barcode or SKU":"Ticket code");
        second->setMaxLength(3000);cameraButton(box,second,[=](QString){
            if(!pack&&!first->text().trimmed().isEmpty()&&!waiting)emit second->returnPressed();
            else notice(pack?"Check the item, then confirm packing.":"Enter the gate name to continue.");
        });
        auto *event=new QComboBox;event->setMinimumContentsLength(8);
        event->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
        event->addItem("All assigned events","");
        for(QJsonValue e:data["events"].toArray())
            if(!e["deleted_at"].isString())event->addItem(e["name"].toString(),e["id"].toString());
        box->addWidget(event);event->setVisible(!pack);
        if(!pack){gateControls(box,first,second,event);return;}
        // A lost acknowledgement must retry the original payload, even after a
        // page refresh. The server deduplicates using this exact operation ID.
        auto lockItem=[=](bool locked){
            first->setReadOnly(locked);
            second->setProperty("reviewing",locked);
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
            second->setReadOnly(true);second->setFocusPolicy(Qt::NoFocus);
#else
            second->setReadOnly(locked);
#endif
            if(locked){
                first->setText(packingRequest.value("input")["tracking"].toString());
                second->setText(packingRequest.value("input")["code"].toString());
            }else second->clear();
        };
        auto *reminder=label(box,"Unconfirmed item. Retry this item before scanning the next one.","muted");
        reminder->setVisible(!packingRequest.isEmpty());
        if(!packingRequest.isEmpty()){
            lockItem(true);
        }
        auto finish=[=](QString result){
            if(!outbox().remove(packFile())){
                notice("Cannot clear the saved item. Check storage before continuing.");return;
            }
            packingRequest={};lockItem(false);reminder->hide();notice(result);
        };
        auto *submit=button(box,"Verify and pack one item",[=]{
            if(waiting)return;
            if(packingRequest.isEmpty()){
                Obj input{{"tracking",first->text().trimmed()},{"code",itemCode(second->text())}};
                if(text(input,"tracking").isEmpty()||text(input,"code").isEmpty()){
                    notice("Enter the tracking number and product code.");return;
                }
                packingRequest={{"actor",str("actor")},{"tenant",str("tenant")},{"id",uuid()},{"input",input}};
                if(!pendingPacks().isEmpty() || !saveRequest(packFile(),packingRequest)){
                    packingRequest={};notice("Item not sent. Check pending items and local storage.");return;
                }
            }
            lockItem(true);reminder->show();
            api("/action/pack",packingRequest,[=](QJsonValue v){
                if(!v["done"].isBool()){notice("Packing unconfirmed. Retry the same item.");return;}
                finish(v["done"].toBool()?"Item packed. Ready for dispatch.":"Item packed. Scan the next item.");
            },false,[=](int status,QString why){
                if(status==400||status==409||status==422){
                    finish(why);
                }else notice("Packing unconfirmed. Retry the same item. "+why);
            });
        },"primary");
        connect(second,&QLineEdit::returnPressed,submit,&QPushButton::click);
    }
#ifdef BM_INTEGRATION_TEST
#include "harness.h"
#endif

