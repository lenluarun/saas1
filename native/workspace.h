#pragma once
#include "updates.h"
#include "charts.h"
#include "workspaceNetwork.h"

class Workspace final : public QWidget {
    WorkspaceNetwork net;
    QSettings settings;
    // Register only the bytes that were checked against the authenticated manifest.
    // Qt requires this storage to stay alive until the resource is unmounted.
    QMap<QString,QByteArray> resources;
    void unmount(){
        for(auto it=resources.cbegin();it!=resources.cend();++it)
            QResource::unregisterResource(reinterpret_cast<const uchar*>(it.value().constData()),"/modules/"+it.key());
        resources.clear();
    }
    QVBoxLayout *root = new QVBoxLayout(this);
    QLabel *message = new QLabel;
    QScrollArea *scroll = new QScrollArea;
    QBoxLayout *workArea = new QBoxLayout(QBoxLayout::LeftToRight);
    QPointer<QFrame> paperPane;
    QPointer<QScrollArea> section;
    QPointer<QWidget> searchBar;
    QPointer<QLabel> breadcrumb;
    QTimer refresh, deadline;
    QElapsedTimer lastCheck, accessClock;
    QDateTime accessEnd;
    qint64 allowedMs=0;
    // The license timer only enforces a local deadline. It must never start
    // another request, even on early delivery or after a wall-clock change.
    bool checkDeadline(){
        if(!accessEnd.isValid())return true;
        const auto left=qMin(allowedMs-accessClock.elapsed(),
                             QDateTime::currentDateTimeUtc().msecsTo(accessEnd));
        if(left<=0){
            if(waiting)deadline.start(500);
            else signedOut("Access ended. Sign in to check renewal.");
            return false;
        }
        // Long licenses exceed Qt's int millisecond range. Use bounded slices.
        deadline.start(int(qMin<qint64>(left,3600000)));
        return true;
    }
    bool setDeadline(QDateTime end,QDateTime serverTime={}){
        deadline.stop();
        accessEnd=end;
        if(!end.isValid())return true;
        accessClock.start();
        const auto now=QDateTime::currentDateTimeUtc();
        allowedMs=(serverTime.isValid()?serverTime:now).msecsTo(end);
        return checkDeadline();
    }
    void checkWorkspace(bool activated){
        if(profile.isEmpty()||waiting||!checkDeadline())return;
        auto now=QDateTime::currentDateTimeUtc();
        bool renewing=sessionEnd.isValid() && now>=sessionEnd.addSecs(-90) && !resumeGrant.isEmpty() && !disconnected;
        if((!renewing&&sessionEnd.isValid()&&now>=sessionEnd)||(disconnected&&offlineEnd.isValid()&&now>=offlineEnd)){
            signedOut("Reconnect and sign in to continue.");return;
        }
        // Closing a popup, permission dialog or file picker can activate the
        // application repeatedly. Coalesce those signals with normal polling.
        if(activated && lastCheck.isValid() && lastCheck.elapsed()<(disconnected?10000:30000) &&
           (!renewing || now<sessionEnd))return;
        lastCheck.start();
        if(renewing)renewWorkspace();
        else sync(true);
    }
    Obj lastManifest;
    QVBoxLayout *body = nullptr;
    QBoxLayout *shell = nullptr;
    QBoxLayout *actions = nullptr;
    QWidget *sidebar = nullptr;
    QPointer<QWidget> panelToggle;
    bool railCollapsed=false;
    QComboBox *menu = nullptr;
    Obj account, data, packingRequest;
    Arr cachedBills;
    QString billsSynced;
    void forgetBills(){cachedBills={};billsSynced.clear();}
    void setSnapshot(Obj snapshot){
        if(data.value("user")["department"]!=snapshot.value("user")["department"] ||
           data.value("user")["role"]!=snapshot.value("user")["role"] ||
           !screens().contains("bills"))forgetBills();
        if(!owner()||data.value("user")["department"]!=snapshot.value("user")["department"]||
           !screens().contains("receipts"))forgetHistory();
        data=snapshot;
        data["syncedAt"]=QDateTime::currentDateTimeUtc().toString(Qt::ISODate);
    }
    Arr packages, cart;
    Arr readyPackages;
    QString page, profile, feedback, renewEmail;
    bool waiting = false, checkedSetup = false;
    int step = 0, days = 7;
    bool threeDay = false;
    QString productId,channel,coupon,mobile,customerId,customerName,customerEmail;
    Obj exchangeNote;
    QPointer<QDialog> paymentWindow;
    QPointer<QLabel> paymentError;
    QPointer<QPushButton> delayedClick;
    bool polling=false;
    QPointer<QVBoxLayout> cartArea;
    QHash<QString,QPixmap> thumbnails;
    QHash<QString,QPointer<QNetworkReply>> pendingPhotos;
    const QStringList steps{"name","address","footer","taxId","upi"};
    const QMap<QString,QString> titles{
        {"home","Overview"},{"sale","Point of sale"},{"inventory","Inventory"},
        {"putAway","Put away"},{"receive","Receive stock"},{"orders","Orders"},
        {"pack","Pack an order"},{"events","Events"},{"checkin","Gate scanner"},
        {"receipts","Reports"},{"google","Google Workspace"},{"plan","Plan & add-ons"},
        {"setup","Business setup"},{"customers","Customers"},{"bookings","Booking office"},
        {"bills","Bill generator"},{"studio","Receipt studio"},{"scanner","Scanner"},{"settings","Settings"}};

    QString str(QString key) const { return account[key].toString(); }
    bool owner() const { return account["owner"].toBool(); }
    static QString text(Obj obj, QString key) {return obj[key].toString();}
    static QString date(QString iso) {
        return QDateTime::fromString(iso, Qt::ISODate).toLocalTime().toString("dd MMM yyyy · HH:mm");
    }
    static QString number(double value) { return QString::number(value,'g',10); }
    static QDate stockDate(){return QDateTime::currentDateTimeUtc().toOffsetFromUtc(19800).date();}
    static double availableStock(const Obj &p){
        auto day=QDate::fromString(text(p,"stockDay"),Qt::ISODate);
        if(!day.isValid())return p["stock"].toDouble();
        auto age=day.daysTo(stockDate());
        if(age<0||age>1)return 0;
        return qBound(0.,p[age?"availableTomorrow":"availableToday"].toDouble(),qMax(0.,p["stock"].toDouble()));
    }
    static QString qty(Obj p) {return number(availableStock(p))+" "+text(p,"unit");}
    void notice(QString s) {
        if(paymentError&&paymentWindow&&paymentWindow->isVisible()){
            paymentError->setText(s);paymentError->setVisible(!s.isEmpty());
            if(!s.isEmpty())return;
        }
        message->setText(s);
        message->setVisible(!s.isEmpty());
    }
    void busy(bool value) {
        waiting=value;
        if(!value){
            polling=false;
            if(delayedClick){
                QPointer<QPushButton> next=delayedClick;delayedClick=nullptr;
                QTimer::singleShot(0,this,[=]{
                    if(next&&next->isVisible()&&next->isEnabled()&&!next->window()->isModal()&&!paymentWindow)
                        next->click();
                });
            }
        }
        if(scroll->isEnabled()==value)scroll->setEnabled(!value);
        if(paymentWindow)paymentWindow->setEnabled(!value);
        if(value)setCursor(Qt::BusyCursor);else unsetCursor();
    }

    void api(QString path, Obj post, Callback done, bool background=false, std::function<void(int,QString)> failed={}) {
        if(waiting) return;
#ifdef BM_DEVICE_ONLY
        if(!WorkspaceNetwork::permits(path)){
            deviceRequest(path,post,done,failed);return;
        }
#endif
        QNetworkRequest request{QUrl(origin+"/api"+path)};
        if(QStringLiteral(BM_EDITION)!="sheets")request.setRawHeader("X-BM-Edition",BM_EDITION);
        const bool probe=path=="/native/ready" || path.startsWith("/native/ready?");
        if(probe){
            request.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
            request.setAttribute(QNetworkRequest::CookieSaveControlAttribute,QNetworkRequest::Manual);
            request.setAttribute(QNetworkRequest::AuthenticationReuseAttribute,QNetworkRequest::Manual);
            request.setAttribute(QNetworkRequest::CacheLoadControlAttribute,QNetworkRequest::AlwaysNetwork);
            request.setAttribute(QNetworkRequest::CacheSaveControlAttribute,false);
            request.setRawHeader("Cache-Control","no-store");
            request.setRawHeader("Accept","application/json");
        }
        request.setTransferTimeout(20000);
        request.setPriority(QNetworkRequest::HighPriority);
        request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
        request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
        request.setRawHeader("X-BM-Client","native");
#ifdef Q_OS_WIN
        request.setRawHeader("User-Agent","LenluBM/" BM_VERSION " (Windows)");
#else
        request.setRawHeader("User-Agent","LenluBM/" BM_VERSION);
#endif
        auto *reply=post.isEmpty()?net.get(request):net.post(request,QJsonDocument(post).toJson(QJsonDocument::Compact));
        waiting=true;
        polling=background && (path=="/native/manifest"||path=="/data"||path=="/native/resume");
        if(!background){
            busy(true);
            if(profile.isEmpty())notice("Connecting…");
            else if(path=="/action/sale")notice("Completing…");
        }
        connect(reply,&QNetworkReply::finished,this,[=]{
            reply->deleteLater();
            busy(false);
            const int status=reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            auto raw=reply->readAll();
            auto result=QJsonDocument::fromJson(raw);
            Obj obj=result.object();
            if(path=="/logout"){signedOut();return;}
            if(path=="/login" && obj["renewable"].toBool()){
                renewEmail=post["email"].toString(); login();
                notice("License expired. Verify your credentials to request renewal.");return;
            }
            if(path=="/login" && status==401){
                notice(obj["error"].toString("Check your email, password and authentication code."));
                return;
            }
            // Readiness happens before authentication. A gateway challenge here
            // must not clear the existing private offline session or hide the cause.
            if(probe && failed && (status!=200 || reply->error())){
                failed(status,obj["code"].toString());return;
            }
            if(probe){
                const auto type=reply->header(QNetworkRequest::ContentTypeHeader).toString().section(';',0,0).trimmed();
                done(type.compare("application/json",Qt::CaseInsensitive)==0 && result.isObject()?obj:Obj{});
                return;
            }
            if(status==401 || (status==403 && path!="/login")){
                if(failed)failed(status,obj["error"].toString());
                signedOut(obj["error"].toString("Access changed. Sign in again.")); return;
            }
            if(path.startsWith("/native/resources/")){
                if(status!=200 || reply->error() || raw.size()>1024*1024){
                    signedOut("Unable to download workspace resources.");return;
                }
                done(QString::fromLatin1(raw.toBase64()));return;
            }
            if(status!=200 || reply->error() || result.isNull()){
                QString error=obj["error"].toString("Unable to connect. Check your connection and try again.");
                if(failed){failed(status,error);return;}
                if(!status && reply->error()!=QNetworkReply::SslHandshakeFailedError &&
                   path=="/native/manifest" && restoreOffline())return;
                if(background && status==503 && path=="/data" && !data.isEmpty()){
                    disconnected=true;notice(error);return;
                }
                if(!status && reply->error()!=QNetworkReply::SslHandshakeFailedError && !profile.isEmpty() &&
                   (path=="/native/manifest" || (background&&path=="/data")) && !data.isEmpty() && !packages.isEmpty()){
                    disconnected=true;notice("Offline · Saved transactions will sync after reconnecting.");return;
                }
                if(path.startsWith("/native/packages/") || path=="/data" || path=="/native/manifest")
                    signedOut(error,(!status||status>=500)&&!resumeGrant.isEmpty());
                else notice(error);
                return;
            }
            if(!background) notice("");
            if(path.startsWith("/native/packages/")) done(QString::fromUtf8(raw));
            else if(result.isArray()) done(result.array());
            else done(obj);
        });
    }
    void signedOut(QString why={},bool preserveGrant=false) {
        closePayment();
        for(auto *preview:findChildren<QDialog*>("paperPreview"))preview->reject();
        if(!preserveGrant&&!profile.isEmpty())outbox().remove(cacheFile());
#ifdef BM_DEVICE_ONLY
        deviceState={};loadedLots={};
#endif
        resumeGrant.clear();
        if(!preserveGrant)saveSession({});
        rememberDevice=false;restoring=false;savedLogin={};sessionEnd={};offlineEnd={};
        forgetKey();passLists.clear();gateEvent.clear();gateName.clear();gateConflicts.clear();
        disconnected=false; rejected.clear(); syncedEdits.clear(); refresh.stop(); deadline.stop();
        lastCheck.invalidate();accessEnd={};lastManifest={};checkedSetup=false; unmount();
        net.setCookieJar(new QNetworkCookieJar(&net));
        account={}; packages={}; readyPackages={}; data={}; cart={}; packingRequest={}; page.clear(); profile.clear();
        feedback.clear(); renewEmail.clear();clearSale();channel.clear();thumbnails.clear();pendingPhotos.clear();productId.clear();inventoryTerm.clear();pickedStock.clear();inventoryOffset=0;lowOnly=false;showDeleted=false;
        forgetBills();
        reportStaff.clear();reportChannel.clear();reportMethod.clear();reportDept.clear();
        forgetHistory();reportDays=7;reportTab=0;reportFrom={};reportTo={};
        theme(); login(); notice(why);
    }

    // UI primitives use the same type, colors and spacing as the workspace.
    bool dark() const {return !account.isEmpty() && settings.value("dark",false).toBool();}
    QIcon glyph(QString key) const {
        QFile f(":/icons/"+key+".svg");
        for(const auto &module:resources.keys()){
            auto path=":/modules/"+module+"/"+key+".svg";
            if(QFile::exists(path)){f.setFileName(path);break;}
        }
        if(!f.open(QFile::ReadOnly))return {};
        auto bytes=f.readAll();if(dark())bytes.replace("#60655b","#caccc4");
        QSvgRenderer icon(bytes);
        QPixmap p(36,36);p.fill(Qt::transparent);QPainter paint(&p);icon.render(&paint);paint.end();
        return QIcon(p);
    }
    void theme() {
        QString style=R"CSS(
        QWidget{background:transparent;color:%1;font-size:13px;}
        QWidget#window,QWidget#base{background:%2}
        QLabel#title,QLabel#brand,QLabel#wordmark{font-family:"Barlow Condensed ExtraBold";font-weight:700;letter-spacing:-0.3px}
        QLabel#title{font-size:52px;letter-spacing:-0.65px}
        QLabel#brand{font-size:24px;}
        QLabel#wordmark{font-family:"Barlow Condensed Black";font-size:32px;font-weight:900;letter-spacing:0px}
        QLabel#muted{color:%3;font-size:12px}
        QLabel#amount{font-family:"Barlow Condensed ExtraBold";font-size:36px;font-weight:700}
        QLabel#eyebrow{font-size:10px;font-weight:700;letter-spacing:1px;padding-left:10px}
        QFrame#card,QFrame#login{background:%4;border:1px solid %1}
        QFrame#login{border:2px solid %1;border-radius:14px}
        QFrame#login QPushButton{border-radius:7px}
        QLabel#editionTag{background:#ffdc34;color:#171813;font-weight:700;font-size:11px;padding:4px 10px;border-radius:6px}
        QFrame#login QLabel#brand{letter-spacing:0px}
        QScrollBar:vertical{width:9px;background:%2;border:none}
        QScrollBar::handle:vertical{background:%5;border-radius:4px;min-height:28px}
        QScrollBar::add-line:vertical,QScrollBar::sub-line:vertical{height:0}
        QScrollBar::add-page:vertical,QScrollBar::sub-page:vertical{background:transparent}
        QPushButton:focus{border:2px solid #bf8200}
        QFrame#login QLineEdit{border-radius:7px}
        QFrame#side{background:%6;border-right:2px solid %1}
        QFrame#top{background:%4;border-bottom:2px solid %1}
        QScrollArea{border:none}
        QLineEdit,QComboBox,QListWidget,QPlainTextEdit,QDateTimeEdit{background:%4;border:1px solid %5;padding:8px;min-height:20px}
        QLineEdit:focus,QComboBox:focus{border-color:#efae25}
        QComboBox::drop-down{border:0;width:23px;}
        QComboBox::down-arrow{image:url(:/icons/drop.svg);width:12px;height:12px}
        QComboBox QAbstractItemView{background:%4;color:%1;selection-background-color:#ffe137;selection-color:#151613}
        QListWidget::item{padding:10px;border-bottom:1px solid %5}
        QListWidget::item:selected{background:#ffe137;color:#151613}
        QPushButton{background:%4;border:1px solid %1;padding:8px 12px;font-weight:700;min-height:19px}
        QPushButton:hover{background:%6}
        QPushButton#primary{background:#ffdc34;color:#171813;border-color:#171813}
        QPushButton#primary:hover{background:#f9cd08}
        QPushButton#nav,QPushButton#active{text-align:left;border:0;padding:9px 12px;min-height:21px;color:%3;background:transparent}
        QPushButton#nav:hover{background:%4}
        QPushButton#active{padding:8px 12px;background:#ffe137;color:#181914;border-top:1px solid #181914;border-bottom:1px solid #181914}
        QPushButton#flat{background:transparent;border:none;padding:5px;}
        QPushButton#flat:hover{background:%6}
        QPushButton:disabled{color:#888}
        QLabel#notice{background:#fff1c6;color:#493316;padding:10px 16px}
        QCheckBox{spacing:9px;padding:4px 0}
        QCheckBox::indicator{width:16px;height:16px;border:1px solid %3;background:%4;border-radius:2px}
        QCheckBox::indicator:checked{background:#ffdc34;border:1px solid #151613;image:url(:/icons/check.xpm)}
        )CSS";
        setStyleSheet(style.arg(dark()?"#eef0e9":"#262823",dark()?"#1b1c19":account.isEmpty()?"#f8f7f1":"#f4f3ed",
          dark()?"#b7beb1":"#666b62",dark()?"#282a24":"#fffefa",dark()?"#5c6054":"#b7b7ab",dark()?"#20221e":"#f7f6ef"));
    }
    QBoxLayout* reset(bool centered,QString badge={}) {
        // Hide pages before detaching them. A visible, parentless widget can
        // become a temporary native window on Windows.
        if(auto *old=scroll->widget()){old->hide();scroll->takeWidget();old->deleteLater();}
        closePayment();clearPaperPane();cartArea=nullptr;panelToggle=nullptr;
        sidebar=nullptr; menu=nullptr; section=nullptr; searchBar=nullptr;breadcrumb=nullptr;
        auto *base=new QWidget; base->setObjectName("base");
        auto *line=new QHBoxLayout(base);
        line->setContentsMargins(0,0,0,0); line->setSpacing(0);
        line->setSizeConstraint(QLayout::SetMinAndMaxSize);
        shell=line;
        if(!centered)return line;
        auto *frame=new QFrame;frame->setObjectName("login");frame->setMaximumWidth(420);
        frame->setSizePolicy(QSizePolicy::Expanding,QSizePolicy::Maximum);
        line->setContentsMargins(12,20,12,20); line->addStretch(); line->addWidget(frame,100);line->addStretch();
        auto *v=new QVBoxLayout(frame);
        const int pad=width() && width()<420?16:32;
        v->setContentsMargins(pad,27,pad,30);v->setSpacing(9);
        if(badge.isEmpty())brand(v);
        else {
            auto *head=row(v);brand(head);head->addStretch();
            auto *tag=label(head,badge,"editionTag");tag->setWordWrap(false);
            tag->setFixedHeight(25);
        }
        v->addSpacing(12);
        return v;
    }
    QHBoxLayout* row(QBoxLayout* container) {
        auto *l=new QHBoxLayout;l->setSpacing(8);container->addLayout(l);return l;
    }
    QLabel *label(QBoxLayout* box,QString caption,QString style={}) {
        auto *l=new QLabel; l->setTextFormat(Qt::PlainText);l->setText(style=="title"||style=="brand"?caption.toUpper():caption);l->setWordWrap(true);
        l->setObjectName(style);box->addWidget(l);return l;
    }
    void brand(QBoxLayout* box) {
        auto *l=label(box,"","wordmark");l->setTextFormat(Qt::RichText);
        l->setText("LENLU BM<span style='color:#f3452d'>.</span>");
    }
    QPushButton *button(QBoxLayout *box,QString caption,Action act,QString style={}) {
        auto *b=new QPushButton(caption.replace("&","&&"));b->setObjectName(style);
        b->setCursor(Qt::PointingHandCursor);
        connect(b,&QPushButton::clicked,this,[=]{
            if(!waiting || (polling && b->property("cartEdit").toBool()))act();
            else if(polling && !paymentWindow && !delayedClick)delayedClick=b;
            else if(polling)notice("Refreshing the workspace. Try again shortly.");
        });box->addWidget(b);return b;
    }
    QLineEdit *field(QBoxLayout *box,QString caption,QString value={},QString hint={}) {
        auto *l=label(box,caption);
        auto *e=new QLineEdit(value);e->setAccessibleName(caption);e->setPlaceholderText(hint);
        e->setMaxLength(250);l->setBuddy(e);box->addWidget(e);return e;
    }
    QVBoxLayout *card(QBoxLayout *parent,QString title={}) {
        auto *panel=new QFrame; panel->setObjectName("card");
        auto *v=new QVBoxLayout(panel);v->setContentsMargins(16,16,16,16);v->setSpacing(10);
        parent->addWidget(panel);if(!title.isEmpty())label(v,title,"brand");return v;
    }
    // Retry only the anonymous GET when a gateway returns a stale or unrelated
    // success response. Never retry a password or send it to a website workspace.
    void preparePrivateLogin(Action authenticate,bool retry=false) {
        auto path=QString("/native/ready");
#ifndef BM_DEVICE_ONLY
        if(retry)path+="?check="+QUuid::createUuid().toString(QUuid::WithoutBraces);
#endif
        api(path,{},[=](QJsonValue status){
            if(status["storage"]==BM_EDITION && status["schema"].isDouble() && status["schema"].toDouble()==1){
                authenticate();return;
            }
            if(!retry){preparePrivateLogin(authenticate,true);return;}
            if(status["storage"]=="site")
                notice("This is the website workspace. Use standard BM sign-in. No credentials were sent.");
            else
                notice("This workspace edition could not be verified. Check your connection and app version, then try again. No credentials were sent.");
        },false,[this](int status,QString code){
            if(status==409 && code=="BM_SETUP_REQUIRED"){
                notice("Ask the OGD owner to create the first BM workspace. Your credentials were not sent.");
                return;
            }
#ifdef BM_LOCAL_STAGE
#ifdef Q_OS_ANDROID
            notice("This Android device cannot reach the local test service. No credentials were sent.");
#else
            notice("Open Start-Local-Test.ps1, wait for the ready message, then retry. No credentials were sent.");
#endif
#else
            if(status==403)notice("The private workspace check was blocked. No credentials were sent.");
            else if(status==503 && code=="BM_CLOUD_UNAVAILABLE")
                notice("Cloud storage is unavailable. Ask the workspace administrator to check the BM Cloud database. Your credentials were not sent.");
            else if(status==503)notice("Workspace sign-in is temporarily unavailable. Retry shortly or contact the OGD owner. Your credentials were not sent.");
            else notice("Workspace server unavailable. Your credentials were not sent.");
#endif
        });
    }
#ifndef BM_LOCAL_STAGE
    void resetWorkspacePassword(QString address, bool enterCode=false) {
        auto *box=reset(true);
        auto *heading=label(box,"Reset password","title");
        if(width()<500)heading->setStyleSheet("font-size:32px");
        label(box,"Lenlu BM · Private workspace","muted");
        if(!enterCode){
            label(box,"Enter your business email. If the account is eligible, OGD will send an eight-digit code.","muted");
            auto *email=field(box,"Business email",address);
            email->setInputMethodHints(Qt::ImhEmailCharactersOnly);
            auto *send=button(box,"Send reset code",[=]{
                const auto to=email->text().trimmed();
                if(!to.contains('@')){notice("Enter your business email.");return;}
                api("/native/auth/forgot",{{"email",to}},[this,to](QJsonValue result){
                    if(result["ok"]!=true){notice("Reset service unavailable. Please try later.");return;}
                    resetWorkspacePassword(to,true);
                });
            },"primary");
            connect(email,&QLineEdit::returnPressed,send,&QPushButton::click);
            button(box,"I already have a code",[=]{
                const auto to=email->text().trimmed();
                if(!to.contains('@')){notice("Enter the email used to request the code.");return;}
                resetWorkspacePassword(to,true);
            },"flat");
        }else{
            label(box,"Check your inbox for a code from OGD. Use the latest code within 10 minutes.","muted");
            auto *accountEmail=field(box,"Business email",address);
            accountEmail->setReadOnly(true);
            auto *code=field(box,"Eight-digit reset code");
            code->setInputMethodHints(Qt::ImhDigitsOnly|Qt::ImhSensitiveData);
            code->setMaxLength(8);
            code->setValidator(new QRegularExpressionValidator(QRegularExpression("[0-9]{0,8}"),code));
            auto *next=field(box,"New password · 12+ characters");
            auto *confirm=field(box,"Confirm new password");
            for(auto *input:{next,confirm}){
                input->setEchoMode(QLineEdit::Password);
                input->setMaxLength(128);
            }
            auto *save=button(box,"Save new password",[=]{
                if(code->text().size()!=8){notice("Enter the eight-digit reset code.");return;}
                if(next->text().size()<12){notice("Use at least 12 characters.");return;}
                if(next->text()!=confirm->text()){notice("Passwords do not match.");return;}
                Obj payload{{"email",address},{"code",code->text()},{"password",next->text()}};
                next->clear();confirm->clear();code->clear();
                api("/native/auth/reset",payload,[this](QJsonValue result){
                    if(result["ok"]!=true){notice("Reset could not be confirmed. Try signing in.");return;}
                    signedOut("Password updated. Sign in with your new password.");
                });
            },"primary");
            connect(confirm,&QLineEdit::returnPressed,save,&QPushButton::click);
            button(box,"Change email or request a new code",[=]{resetWorkspacePassword(address);},"flat");
        }
        button(box,"Back to sign-in",[this]{login();notice({});},"flat");
        scroll->setWidget(shell->parentWidget());
        notice({});
    }
#endif
    void login() {
        const bool local=QStringLiteral(BM_EDITION)=="local";
        const bool desktopEdition=local||QStringLiteral(BM_EDITION)=="cloud";
        auto *box=reset(true,desktopEdition?(local?"LOCAL":"CLOUD"):"");
        bool expired=!renewEmail.isEmpty();
        auto *heading=label(box,expired?"Renew license":"Staff sign-in","title");
        heading->setStyleSheet(width()<500?"font-size:32px":"font-size:40px");
        label(box,desktopEdition?(local?"Use your BM account. Records stay on this device.":"Use your BM account to access shared records."):"Your commerce workspace","muted");
        if(desktopEdition&&!expired){
            auto *actions=row(box);
            auto *help=button(actions,"First sign-in",[]{});
            help->setCheckable(true);
            help->setIcon(glyph("right"));
            auto *test=button(actions,"Check connection",[this,local]{
                preparePrivateLogin([this,local]{
                    notice(local?"Local sign-in is available. No password sent.":"Cloud sign-in is available. No password sent.");
                });
            });
            test->setIcon(glyph("refresh"));
            for(auto *b:{help,test})b->setStyleSheet("font-size:12px;padding:5px;");
            test->setToolTip("Check BM availability without submitting your email or password");
            auto *steps=label(box,"Open your owner’s invitation to choose a password, or use the temporary password they gave you. Your OGD account is for activation. If you own the business, open Owner tools → Desktop licenses → Lenlu BM in OGD to check access.","muted");
            steps->hide();
            connect(help,&QPushButton::toggled,steps,&QWidget::setVisible);
            connect(help,&QPushButton::toggled,steps,[=](bool open){help->setIcon(glyph(open?"drop":"right"));});
        }
#ifdef BM_LOCAL_STAGE
        auto *statusLine=row(box);
        auto *service=label(statusLine,"Checking local workspace…","muted");
        statusLine->setStretchFactor(service,1);
        auto probe=[=]{
            service->setText("Checking local workspace…");
            QNetworkRequest request{QUrl(origin+"/api/native/ready")};
            request.setRawHeader("X-BM-Client","native");
            request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
            request.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
            request.setTransferTimeout(4000);
            auto *reply=net.get(request);
            connect(reply,&QNetworkReply::finished,service,[=]{
                auto check=QJsonDocument::fromJson(reply->readAll()).object();
                bool ready=!reply->error() && check["storage"]=="sheets" && check["schema"]==1;
                service->setText(ready?"Local test server ready":"Local test server unavailable");
                service->setStyleSheet(ready?"background:#e4f1df;color:#24552a;padding:6px;font-weight:700":
                    "background:#fff0c3;color:#754415;padding:6px;font-weight:700");
            });
            connect(reply,&QNetworkReply::finished,reply,&QObject::deleteLater);
        };
        button(statusLine,"Check again",probe,"flat");probe();
#ifdef Q_OS_ANDROID
        label(box,"This test build uses this device’s loopback address. The PC launcher alone cannot connect a phone. Use test accounts only.","muted");
#else
        label(box,"Run Start-Local-Test.ps1 separately and keep it open. Use a test email and the password chosen for this session.","muted");
#endif
#endif
        auto *email=field(box,"Email",renewEmail);
#ifdef BM_LOCAL_STAGE
        email->setPlaceholderText("owner@example.invalid");
        auto *roles=row(box);
        for(QString role:{"Owner","Cashier","Floor"}){
            auto *pick=button(roles,role,[=]{email->setText(role.toLower()+"@example.invalid");},"flat");
            pick->setToolTip("Use the "+role.toLower()+" test account");
        }
#endif
        email->setInputMethodHints(Qt::ImhEmailCharactersOnly);
        auto *passwordLabel=row(box);auto *caption=label(passwordLabel,"Password");passwordLabel->addStretch();
        auto *toggle=button(passwordLabel,"Show",[]{},"flat");
        toggle->setStyleSheet("padding:0 3px;font-size:12px");
        auto *pw=new QLineEdit;pw->setMaxLength(128);pw->setEchoMode(QLineEdit::Password);
        pw->setAccessibleName("Password");caption->setBuddy(pw);box->addWidget(pw);
        QWidget::setTabOrder(email,pw);QWidget::setTabOrder(pw,toggle);
        toggle->setAccessibleName("Show password");
        toggle->setFixedWidth(58);
        toggle->setCheckable(true);
        connect(toggle,&QPushButton::toggled,pw,[=](bool shown){
            pw->setEchoMode(shown?QLineEdit::Normal:QLineEdit::Password);
            toggle->setText(shown?"Hide":"Show");
            toggle->setAccessibleName(shown?"Hide password":"Show password");
        });
        connect(qApp,&QApplication::applicationStateChanged,pw,[=](Qt::ApplicationState state){
            if(state!=Qt::ApplicationActive)toggle->setChecked(false);
        });
        auto *code=field(box,"Authenticator or recovery code (if enabled)");
        code->setMaxLength(32);code->setEchoMode(QLineEdit::Password);
#ifndef BM_LOCAL_STAGE
        button(box,"Forgot password?",[=]{
            pw->clear();code->clear();
            resetWorkspacePassword(email->text().trimmed());
        },"flat");
#endif
        QFile file(":/terms.txt");
        if(!file.open(QFile::ReadOnly)){notice("License unavailable. Repair this installation.");return;}
        auto bytes=file.readAll();
        auto consent="terms/"+hashOf(bytes);
        auto *accept=new QCheckBox("I accept the workspace license");
        auto *terms=new QPlainTextEdit(QString::fromUtf8(bytes));terms->setReadOnly(true);terms->setFixedHeight(142);
        bool needs=!settings.contains(consent);
        box->addWidget(terms);box->addWidget(accept);terms->setVisible(needs);accept->setVisible(needs);
        auto *remember=new QCheckBox("Stay signed in on this device");
        box->addWidget(remember);remember->setChecked(true);remember->setVisible(!expired);
        auto *submit=button(box,expired?"Request renewal":needs?"Accept and continue":"Sign in",[=]{
            toggle->setChecked(false);
            if(needs && !accept->isChecked()){notice("Review and accept the license to continue.");return;}
            if(email->text().trimmed().isEmpty()||pw->text().isEmpty()){notice("Enter your email and password.");return;}
            if(needs) settings.setValue(consent,QDateTime::currentDateTimeUtc().toString(Qt::ISODate));
            Obj payload{{"email",email->text().trimmed()},{"password",pw->text()},{"code",code->text()},{"renew",expired}};
            payload["remember"]=remember->isChecked()&&!expired;
            preparePrivateLogin([=]{
                rememberDevice=payload["remember"].toBool();
                if(!rememberDevice)saveSession({});
                pw->clear();code->clear();
                api("/login",payload,[=](QJsonValue answer){
                    if(answer["renewal"].toBool())signedOut("Renewal requested. Sign in after the owner renews your plan.");
                    else {renewEmail.clear();resumeGrant=answer["resume"].toString();sync();}
                });
            });
        },"primary");
        connect(email,&QLineEdit::returnPressed,pw,[=]{pw->setFocus();});
        connect(pw,&QLineEdit::returnPressed,submit,&QPushButton::click);
        connect(code,&QLineEdit::returnPressed,submit,&QPushButton::click);
        if(expired)button(box,"Back to sign-in",[this]{signedOut();});
        if(needs) button(box,"Decline and exit",[]{QCoreApplication::quit();});
        else button(box,"View license",[=]{terms->setVisible(!terms->isVisible());});
        auto *publisher=row(box);label(publisher,"Lenlu BM · v" BM_VERSION,"muted");publisher->addStretch();
        auto *lockup=new QLabel;lockup->setPixmap(QIcon(":/brand/lenlu-groups-lockup.svg").pixmap(110,39));publisher->addWidget(lockup);
        if(lockup->pixmap().isNull())lockup->setText("Lenlu Groups");
        scroll->setWidget(shell->parentWidget());
    }
#include "offline.h"
#include "gate.h"
#include "session.h"
#ifdef BM_DEVICE_ONLY
#include "deviceStore.h"
#endif
    void restoreSetup(Obj progress){
        if(progress.isEmpty())return;
        QStringList missed,completed;
        for(auto key:steps){
            if(progress[key]=="skip")missed<<key;
            if(progress[key]=="save")completed<<key;
        }
        settings.setValue("skipped/"+profile,missed);
        settings.setValue("completed/"+profile,completed);
        settings.setValue("defer/"+profile,progress["deferred"].toBool());
        auto next=steps.indexOf(text(progress,"next"));
        settings.setValue("setup/"+profile,int(next<0?steps.size():next));
        settings.sync();
    }
    static bool validManifest(const Obj &m){
#ifndef BM_INTEGRATION_TEST
        if(m["storage"]!=BM_EDITION || !m["paired"].isBool())return false;
#endif
        const auto role=m["role"].toString();
        const bool manager=role=="owner" || role=="manager";
        if(m["schema"]!=1 || !m["packages"].isArray() || !m["owner"].isBool() ||
           (m["owner"].toBool() && role!="owner") ||
           !QStringList{"owner","manager","cashier","floor","gate","packer"}.contains(role) ||
           !QStringList{"active","two-days","last-day"}.contains(m["license"].toString()) ||
           m["operator"].toString().trimmed().isEmpty())return false;
        for(QString key:{"tenant","actor"}){
            auto id=m[key].toString();
            if(id.trimmed().isEmpty() || id.contains('/') || id.contains('\\'))return false;
        }
        QSet<QString> ids;
        static const QRegularExpression digest("^[0-9a-f]{64}$");
        for(QJsonValue pkg:m["packages"].toArray()){
            const auto id=pkg["id"].toString();
            const bool allowed=(id=="retail" && (manager || role=="cashier" || role=="floor")) ||
                (id=="commerce" && (manager || role=="packer")) ||
                (id=="events" && (manager || role=="gate")) || (id=="studio" && manager) ||
                (id=="reports" && role=="owner") || (id=="google" && m["owner"].toBool());
            if(!allowed || ids.contains(id) || !digest.match(pkg["sha256"].toString()).hasMatch() ||
               !digest.match(pkg["resourceSha256"].toString()).hasMatch())return false;
            ids.insert(id);
        }
        return true;
    }
    // A successful business write has already been authorized. Reload the
    // canonical data once. Login, renewal and scheduled permission checks
    // still use the complete manifest and signed workspace packages.
    void refreshAfterWrite(bool keepReceipt=false){
        if(str("storage")!="cloud"){sync();return;}
        api("/data",{},[=](QJsonValue result){
            if(result["tenant"]["id"]!=str("tenant")||result["user"]["id"]!=str("actor")){
                signedOut("Workspace changed. Please sign in.");return;
            }
            if(result["user"]["role"]!=data.value("user")["role"] ||
               result["user"]["department"]!=data.value("user")["department"]){
                sync();return;
            }
            setSnapshot(result.toObject());rememberWorkspace();
            if(!keepReceipt)showPage(page);
        },keepReceipt,[=](int status,QString error){
            if(status==401||status==403)return;
            disconnected=true;
            if(!keepReceipt)showPage(page);
            notice("Saved. Refresh to reload the latest workspace. "+error);
        });
    }
    void sync(bool automatic=false) {
        if(waiting)return;
        lastCheck.start();
        if(!automatic){rejected.clear();gateConflicts.clear();}
        api("/native/manifest",{},[=](QJsonValue answer){
            Obj next=answer.toObject();
            if(!validManifest(next) || (QStringLiteral(BM_EDITION)!="sheets" &&
                text(next,"storage")!=QStringLiteral(BM_EDITION))){
                signedOut("Invalid workspace access or license. Sign in again to refresh your permissions.");return;
            }
            auto identity=next["tenant"].toString()+"/"+next["actor"].toString();
            if(!savedLogin.isEmpty() && (next["tenant"]!=savedLogin["tenant"]||next["actor"]!=savedLogin["actor"])){
                signedOut("Sign in to verify this workspace.");return;
            }
            savedLogin={};
            if(!profile.isEmpty()&&profile!=identity){ signedOut("Workspace changed. Sign in again.");return; }
            auto key=QByteArray::fromHex(next.take("journalKey").toString().toLatin1());
            if(key!=journalKey){forgetKey();journalKey=key;lastManifest={};}
            const auto expiry=QDateTime::fromString(text(next,"expires"),Qt::ISODate);
            if(!next.value("expires").isNull() && next.contains("expires") && !expiry.isValid()){
                signedOut("Invalid license expiry. Reconnect to verify access.");return;
            }
            const auto clock=QDateTime::fromString(text(next,"now"),Qt::ISODate);
            // Missing clock samples use the local UTC limit. A malformed
            // supplied clock must not restart a timer or extend the license.
            if(expiry.isValid()&&next.contains("now")&&!clock.isValid()){
                signedOut("Cannot verify license expiry. Sign in again.");return;
            }
            if(!setDeadline(expiry,clock))return;
            lastCheck.start();
            const bool packagesChanged=account.value("packages")!=next.value("packages");
            if(account.value("assignedEvent")!=next.value("assignedEvent") || packagesChanged){
                forgetHistory();
                passLists.clear();gateEvent.clear();gateName.clear();gateConflicts.clear();
            }
            syncedEdits.removeIf([this](const QString &file){return removeSyncedEdit(file);});
            bool recovered=disconnected;
            disconnected=false;
            // Local setup and branding may differ from the directory. Compare
            // against the last server response, never the edited device model.
            auto manifest=next;
            manifest.remove("now");
            const bool unchanged=lastManifest==manifest;
            lastManifest=manifest;
            if(automatic && unchanged && !recovered){
                account["now"]=next.value("now");
#ifdef BM_DEVICE_ONLY
                rememberWorkspace();return;
#endif
                replayPending();if(waiting)return;
                if(!section){rememberWorkspace();return;}
                api("/data",{},[this](QJsonValue result){
                    if(result["tenant"]["id"]!=str("tenant")||result["user"]["id"]!=str("actor")){
                        signedOut("Workspace changed. Please sign in.");return;
                    }
                    auto snapshot=result.toObject();
                    const bool changed=data.value("sales").toArray()!=snapshot.value("sales").toArray() ||
                                       data.value("products").toArray()!=snapshot.value("products").toArray();
                    setSnapshot(snapshot);
                    rememberWorkspace();
                    if(changed&&page=="home"&&section){
                        int at=section->verticalScrollBar()->value();
                        showPage("home");
                        section->verticalScrollBar()->setValue(at);
                    }
                },true);
                return;
            }
            account=next;
            profile=identity;
            auto keyName="installed/"+profile;
            QStringList accepted=settings.value(keyName).toStringList();
            QStringList keep;
            readyPackages={};
            for(QJsonValue p:next["packages"].toArray()){
                auto id=p["id"].toString();
                if(!settings.contains(keyName)||accepted.contains(id)||!owner())keep<<id;
                else readyPackages.append(p);
            }
            settings.setValue(keyName,keep);
            if(!readyPackages.isEmpty())feedback="Approved packages available in Plan & add-ons.";
            if(owner()&&str("storage")!="local")restoreSetup(account.value("setup").toObject());
            if(packagesChanged){clearSale();channel.clear();}
            packages={}; unmount(); theme();
            installNext(0);
        },automatic);
    }
    void installNext(int index) {
        Arr list;
        for(QJsonValue p:account["packages"].toArray())if(!readyPackages.contains(p))list.append(p);
#ifdef BM_INTEGRATION_TEST
        QDir cache(QDir::currentPath()+"/test-cores");
#else
        QDir cache(QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation)+"/cores");
#endif
        if(!cache.mkpath(".")){signedOut("Cannot create package folder.");return;}
        if(index==0){
            QStringList keep;
            for(QJsonValue entry:list){
                auto id=entry["id"].toString();
                keep<<id+".json"<<id+".rcc";
            }
            for(auto file:cache.entryList({"*.json","*.rcc"},QDir::Files))
                if(!keep.contains(file))cache.remove(file);
        }
        if(index==list.size()){
            if(restoring){
#ifdef BM_DEVICE_ONLY
                if(!loadDevice()){signedOut("Cannot verify the saved device workspace.");return;}
                setSnapshot(deviceSnapshot());
                restoring=false;refresh.start();showPage({});notice("Offline · Device storage");return;
#else
                restoring=false;refresh.start();showPage({});
                notice("Offline · Cached workspace · Pending changes will sync on reconnect.");return;
#endif
            }
            api("/data",{},[this](QJsonValue result){
                setSnapshot(result.toObject());
                if(data.value("tenant")["id"]!=str("tenant")||data.value("user")["id"]!=str("actor")){
                    signedOut("Workspace changed. Please sign in.");return;
                }
                rememberWorkspace();lastCheck.start();refresh.start();
                if(str("storage")=="sheets"&&!account["paired"].toBool()&&owner()){
                    checkedSetup=true;page="plan";feedback="Pair your workspace spreadsheet to start.";
                }
                if(!checkedSetup && owner()){
                    checkedSetup=true;
                    step=settings.value("setup/"+profile,0).toInt();
                    if(step<steps.size() && !settings.value("defer/"+profile,false).toBool())page="setup";
                }
                showPage(page);
                replayPending();
            });return;
        }
        const auto entry=list.at(index).toObject();
        auto key=text(entry,"id"),sha=text(entry,"sha256");
        if(!QRegularExpression("^[a-z]{1,24}$").match(key).hasMatch()||sha.size()!=64){
            signedOut("Invalid package manifest.");return;
        }
        auto path=cache.filePath(key+".json");
        auto load=[=](QByteArray bytes,bool write){
            auto obj=QJsonDocument::fromJson(bytes).object();
            if(hashOf(bytes)!=sha||obj["id"]!=key||obj["schema"]!=1||!obj["screens"].isArray()){
                signedOut("Package changed. Sign in to retry.");return;
            }
            if(write){
                QSaveFile file(path);
                if(!file.open(QIODevice::WriteOnly)||file.write(bytes)!=bytes.size()||!file.commit()){
                    signedOut("Cannot install "+key);return;
                }
            }
            auto bundle=cache.filePath(key+".rcc");
            auto expected=text(entry,"resourceSha256");
            auto mount=[=](QByteArray payload,bool save){
                if(!payload.startsWith("qres") || hashOf(payload)!=expected){
                    signedOut("Package integrity check failed.");return;
                }
                if(save){
                    QSaveFile out(bundle);
                    if(!out.open(QFile::WriteOnly)||out.write(payload)!=payload.size()||!out.commit()){
                        signedOut("Cannot install "+key+" resources.");return;
                    }
                }
                if(resources.contains(key) || !QResource::registerResource(
                    reinterpret_cast<const uchar*>(payload.constData()),"/modules/"+key)){
                    signedOut("Invalid workspace resource.");return;
                }
                resources.insert(key,payload);
                packages.append(obj);installNext(index+1);
            };
            QFile existing(bundle);
            if(existing.open(QFile::ReadOnly) && existing.size()<=1024*1024){
                auto payload=existing.readAll();existing.close();
                if(hashOf(payload)==expected){mount(payload,false);return;}
            }
            if(restoring){signedOut("Reconnect to download the missing resource.");return;}
            api("/native/resources/"+key,{},[mount](QJsonValue result){
                mount(QByteArray::fromBase64(result.toString().toLatin1()),true);
            });
        };
        QFile local(path);
        if(local.open(QFile::ReadOnly)){
            auto bytes=local.readAll();local.close();
            if(hashOf(bytes)==sha){load(bytes,false);return;}
        }
        if(restoring){signedOut("Reconnect to download the missing package.");return;}
        api("/native/packages/"+key,{},[load](QJsonValue v){load(v.toString().toUtf8(),true);});
    }

#include "screens.h"

protected:
    void resizeEvent(QResizeEvent *event) override {
        QWidget::resizeEvent(event);
        if(sidebar){
            sidebar->setFixedWidth(railWidth());
            sidebar->setVisible(width()>760&&!railCollapsed);
            if(panelToggle)panelToggle->setVisible(width()>760);
        }
        if(menu)menu->setVisible(width()<=760||railCollapsed);
        if(searchBar)searchBar->setVisible(width()>760);
        updateBreadcrumb();
        fitPaperPane();
        if(body && sidebar)workspaceMargins();
        if((page=="home"||page=="inventory"||page=="sale") && sidebar && !waiting && !scroll->findChild<QCamera*>() && event->oldSize().width()!=width())
            QTimer::singleShot(0,this,[this,key=page]{ if(page==key&&sidebar&&!waiting)showPage(key); });
    }
public:
    ~Workspace() override {forgetKey();unmount();}
    Workspace(){
        setObjectName("window");setWindowTitle(BM_APP_NAME);
        root->setContentsMargins(0,0,0,0);root->setSpacing(0);
        message->setObjectName("notice");message->setTextFormat(Qt::PlainText);message->setWordWrap(true);
        root->addWidget(message);message->hide();
        workArea->setSpacing(0);root->addLayout(workArea,1);workArea->addWidget(scroll,1);
        scroll->setWidgetResizable(true);
        scroll->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
        QScroller::grabGesture(scroll->viewport(),QScroller::TouchGesture);
#endif
        refresh.setInterval(60000);deadline.setSingleShot(true);
#ifdef BM_INTEGRATION_TEST
        refresh.setInterval(1200);
#endif
        deadline.setTimerType(Qt::PreciseTimer);
        connect(&refresh,&QTimer::timeout,this,[this]{checkWorkspace(false);});
        connect(&deadline,&QTimer::timeout,this,[this]{checkDeadline();});
        connect(qApp,&QGuiApplication::applicationStateChanged,this,[this](Qt::ApplicationState state){
            if(state==Qt::ApplicationActive)checkWorkspace(true);
        });
        theme();login();
#ifndef BM_INTEGRATION_TEST
        resumeLogin();
#if !defined(BM_LOCAL_STAGE) && !defined(BM_OGD_DESKTOP)
        checkUpdates(this,origin);
#endif
#else
        startHarness();
#endif
    }
};

