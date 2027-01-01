    QLineEdit *secretField(QBoxLayout *box,QString title){
        auto *input=field(box,title);input->setEchoMode(QLineEdit::Password);
        input->setMaxLength(128);return input;
    }
    void editStaff(Obj member){
        auto *box=reset(true);label(box,"Edit staff","brand");label(box,text(member,"email"));
        auto *name=field(box,"Name",text(member,"name"));
        auto choose=[=](QString title,QStringList list,QString value){
            label(box,title);
            auto *picker=new QComboBox;picker->addItems(list);picker->setCurrentText(value);box->addWidget(picker);
            return picker;
        };
        auto *role=choose("Role",{"manager","cashier","floor","packer","gate"},text(member,"role"));
        auto *scope=choose("Workspace",{"all","grocery","events","business"},member["department"].toString("all"));
        button(box,"Save changes",[=]{
            api("/team/member",{{"action","edit"},{"id",member["id"]},{"name",name->text()},
                {"role",role->currentText()},{"department",scope->currentText()}},[this](QJsonValue){
                feedback="Staff access updated.";sync();
            });
        },"primary");
        button(box,"Remove staff access",[=]{
            auto *confirm=reset(true);
            label(confirm,"Remove "+text(member,"name")+"?","brand");
            label(confirm,"This ends their sessions. Their sales and audit history will be retained.");
            button(confirm,"Confirm removal",[=]{
                api("/team/member",{{"id",member["id"]},{"action","remove"},{"confirm",true}},
                    [this](QJsonValue){feedback="Staff access removed.";sync();});
            });
            finishForm(confirm,"Cancel");
        });
        finishForm(box,"Cancel");
    }
    void staffInvitation(){
        if(!owner()||str("storage")!="cloud"||disconnected){
            notice("Sign in as the business owner and reconnect to invite staff.");return;
        }
        auto *box=reset(true);
        label(box,"Invite staff","brand");
        label(box,"Your teammate sets their own BM password. The link works once for the email below and expires in 24 hours.","muted");
        auto *email=field(box,"Staff email",{},"name@example.com");
        email->setInputMethodHints(Qt::ImhEmailCharactersOnly);
        label(box,"Role");
        auto *role=new QComboBox;role->setAccessibleName("Staff role");box->addWidget(role);
        if(screens().contains("sale")){
            role->addItem("Cashier · Point of sale","cashier");
            role->addItem("Floor staff · Stock","floor");
        }
        if(screens().contains("orders"))role->addItem("Packer · Orders","packer");
        if(screens().contains("events"))role->addItem("Gate staff · Events","gate");
        role->addItem("Manager · All workspaces","manager");
        role->setCurrentIndex(-1);role->setPlaceholderText("Choose access");
        auto *create=button(box,"Create staff link",[=]{
            const auto address=email->text().trimmed().toLower();
            if(!QRegularExpression(R"(^[^\s@]+@[^\s@]+\.[^\s@]+$)").match(address).hasMatch()){
                notice("Enter a valid staff email.");email->setFocus();return;
            }
            if(role->currentIndex()<0){notice("Choose a staff role.");role->setFocus();return;}
            if(!owner()||str("storage")!="cloud"||disconnected||!checkDeadline()){
                notice("Check your owner access and reconnect first.");return;
            }
            const auto access=role->currentText();
            api("/team/invite",{{"email",address},{"role",role->currentData().toString()}},[=](QJsonValue result){
                const auto token=result["token"].toString();
                if(!QRegularExpression("^[0-9a-f]{48}$").match(token).hasMatch()){
                    notice("The invitation could not be verified. Try again.");return;
                }
                const auto url=origin+"/join/private?edition=cloud#"+token;
                auto *done=reset(true);
                label(done,"Invitation ready","brand");
                label(done,address+"\n"+access);
                label(done,"Share privately. Your teammate opens the link or scans the code, sets a password, then signs in to Lenlu BM Cloud. No email was sent.","muted");
                auto *link=field(done,"One-time link · 24 hours",url);
                link->setReadOnly(true);link->setCursorPosition(0);
                button(done,"Copy invitation link",[=]{
                    QApplication::clipboard()->setText(url);
                    if(QApplication::clipboard()->text()==url)notice("Invitation link copied.");
                    else {link->selectAll();notice("Copy the selected link manually.");}
                },"primary");
                auto *reveal=button(done,"Show invitation QR",[]{});reveal->setCheckable(true);
                auto *qr=label(done,"");qr->setAccessibleName("Invitation QR");
                qr->setAlignment(Qt::AlignCenter);qr->hide();
                connect(reveal,&QPushButton::toggled,qr,[=](bool show){
                    if(show){
                        auto image=codeImage(url,204);
                        if(image.isNull()){reveal->setChecked(false);notice("Use the invitation link instead.");return;}
                        qr->setPixmap(QPixmap::fromImage(image));
                    }else qr->clear();
                    reveal->setText(show?"Hide invitation QR":"Show invitation QR");qr->setVisible(show);
                });
                button(done,"Invite another person",[this]{notice({});staffInvitation();},"flat");
                notice({});finishForm(done,"Done");
            });
        },"primary");
        connect(email,&QLineEdit::returnPressed,role,[=]{role->setFocus();});
        create->setEnabled(role->count()>0);
        finishForm(box,"Cancel");
    }
    void staffForm(){
        auto *box=reset(true);label(box,"Add staff","brand");
        if(owner()&&str("storage")=="cloud"){
            button(box,"Invite by link or QR",[this]{staffInvitation();},"primary");
            label(box,"Let staff choose their password, or create an account below with a temporary password.","muted");
        }
        auto *name=field(box,"Name"),*email=field(box,"Email");
        auto *pw=secretField(box,"Temporary password · 12+ characters");
        auto *role=new QComboBox;label(box,"Role");box->addWidget(role);
        if(str("role")=="owner")role->addItems({"owner","manager"});
        role->addItems({"cashier","floor","packer","gate"});role->setCurrentText("cashier");
        auto *department=new QComboBox;label(box,"Workspace");box->addWidget(department);
        auto scope=data.value("user")["department"].toString("all");
        if(scope=="all")department->addItems({"all","grocery","events","business"});
        else department->addItem(scope);
        auto key=uuid();
        button(box,"Add staff",[=]{
            if(name->text().trimmed().isEmpty()){notice("Enter the staff member’s name.");name->setFocus();return;}
            if(!QRegularExpression(R"(^[^\s@]+@[^\s@]+\.[^\s@]+$)").match(email->text().trimmed()).hasMatch()){
                notice("Enter a valid staff email.");email->setFocus();return;
            }
            if(pw->text().size()<12){notice("Use at least 12 characters for the temporary password.");pw->setFocus();return;}
            Obj input{{"name",name->text().trimmed()},{"email",email->text().trimmed()},{"password",pw->text()},
                {"role",role->currentText()},{"department",department->currentText()}};
            pw->clear();action("staff",input,key,"Staff account created.");
        },"primary");
        finishForm(box,"Cancel");
    }
    void accountSecurity(){
        api("/security",{},[this](QJsonValue state){
            auto *box=reset(true);label(box,"Account security","brand");
            label(box,state["email"].toString());
            auto *pw=secretField(box,"Current password");
            if(state["enabled"].toBool())label(box,"Authenticator enabled.","muted");
            else button(box,"Set up authenticator",[=]{
                Obj payload{{"current",pw->text()}};pw->clear();
                api("/security/enroll",payload,[this](QJsonValue result){
                    auto *box=reset(true);label(box,"Set up authenticator","brand");
                    label(box,"Enter this private key in your authenticator app. Do not share it.","muted");
                    auto *key=new QPlainTextEdit(result["key"].toString());
                    key->setReadOnly(true);key->setFixedHeight(80);box->addWidget(key);
                    auto *password=secretField(box,"Current password"),*code=field(box,"Six-digit code");
                    code->setMaxLength(6);
                    button(box,"Enable and sign out everywhere",[=]{
                        Obj payload{{"current",password->text()},{"code",code->text()}};password->clear();code->clear();
                        api("/security/verify",payload,[this](QJsonValue result){
                            signedOut();
                            auto *done=reset(true);label(done,"Recovery codes","brand");
                            label(done,"Save these single-use codes privately. All sessions have ended.");
                            auto *codes=new QPlainTextEdit(strings(result["codes"]).join("\n"));
                            codes->setReadOnly(true);done->addWidget(codes);
                            button(done,"Sign in again",[this]{login();},"primary");
                            scroll->setWidget(shell->parentWidget());
                        });
                    },"primary");
                    finishForm(box,"Cancel");
                });
            });
            auto *next=secretField(box,"New password · 12+ characters");
            button(box,"Change password",[=]{
                Obj payload{{"current",pw->text()},{"password",next->text()}};pw->clear();next->clear();
                api("/security/password",payload,[this](QJsonValue){signedOut("Password changed. Sign in again.");});
            });
            label(box,"Active sessions","brand");
            for(QJsonValue device:state["devices"].toArray()){
                label(box,"Last seen "+date(device["seen"].toString()));
                button(box,"Revoke",[=]{
                    api("/security/revoke",{{"device",device["device"]}},[this](QJsonValue){accountSecurity();});
                });
            }
            button(box,"Sign out everywhere",[this]{
                api("/security/revoke",{{"device","all"}},[this](QJsonValue){signedOut();});
            });
            label(box,"Recent sign-ins","brand");
            for(QJsonValue row:state["history"].toArray())
                label(box,date(row["created_at"].toString())+(row["success"].toBool()?" · Signed in":" · Failed")+
                    (row["unusual"].toBool()?" · New network or browser":""),"muted");
            finishForm(box);
        });
    }
