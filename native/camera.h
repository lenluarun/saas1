// The capture session belongs to this page. Leaving it releases the camera.
static QString decodeCode(const QImage &frame){
    if(frame.isNull())return {};
    auto gray=frame.convertToFormat(QImage::Format_Grayscale8);
    ZXing::ImageView view(gray.constBits(),gray.width(),gray.height(),
                          ZXing::ImageFormat::Lum,int(gray.bytesPerLine()));
    const auto result=ZXing::ReadBarcode(view);
    return result.isValid()?QString::fromStdString(result.text()):QString();
}
struct ScanLatch {
    QString last;
    int missing=0;
    bool accept(const QString &code){
        // A new code is immediately eligible. A held label counts once, until
        // it leaves the view. Ignore single-frame misses caused by autofocus.
        if(code.isEmpty()){
            if(++missing>=2)last.clear();
            return false;
        }
        missing=0;
        if(last==code)return false;
        last=code;return true;
    }
};
static void scanFeedback(){
#if defined(Q_OS_ANDROID)
    QNativeInterface::QAndroidApplication::runOnAndroidMainThread([]{
        // Qt 6.10 returns a typed Context. Use the JNI wrapper for Activity methods.
        QJniObject activity=QNativeInterface::QAndroidApplication::context();
        if(!activity.isValid()||!QNativeInterface::QAndroidApplication::isActivityContext())return;
        auto window=activity.callObjectMethod("getWindow","()Landroid/view/Window;");
        if(!window.isValid())return;
        auto view=window.callObjectMethod("getDecorView","()Landroid/view/View;");
        if(view.isValid())view.callMethod<jboolean>("performHapticFeedback","(I)Z",jint(3));
    });
#elif defined(Q_OS_IOS)
    iosScanFeedback();
#endif
}
void cameraButton(QBoxLayout *box,QLineEdit *input,std::function<void(QString)> scanned={}){
    auto *preview=new QLabel;
    preview->setFixedHeight(180);
    preview->setSizePolicy(QSizePolicy::Ignored,QSizePolicy::Fixed);
    preview->setAlignment(Qt::AlignCenter);
    preview->hide();box->addWidget(preview);
    auto *buttons=row(box);
    auto *toggle=button(buttons,"Camera",[]{});toggle->setIcon(glyph("scanner"));
    if(input->accessibleName()=="Find product")toggle->setShortcut(QKeySequence("F4"));
    auto *manual=button(buttons,"Enter code",[]{});
    auto latch=std::make_shared<ScanLatch>();
    auto paused=std::make_shared<bool>(false);
    auto pulse=std::make_shared<QElapsedTimer>();
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
    input->setReadOnly(true);
    input->setFocusPolicy(Qt::NoFocus);
#endif
    connect(manual,&QPushButton::clicked,input,[=]{
        if(input->property("reviewing").toBool()||waiting)return;
        *paused=true;
        input->setReadOnly(false);input->setFocusPolicy(Qt::StrongFocus);
        input->setFocus(Qt::OtherFocusReason);input->selectAll();
        QGuiApplication::inputMethod()->show();
    });
    connect(input,&QLineEdit::editingFinished,input,[=]{
        *paused=false;
#if defined(Q_OS_ANDROID) || defined(Q_OS_IOS)
        input->setReadOnly(true);input->setFocusPolicy(Qt::NoFocus);
#endif
    });
    auto *session=new QMediaCaptureSession(preview);
    auto *sink=new QVideoSink(session);
    session->setVideoSink(sink);
    auto stop=[=]{
        if(auto *camera=session->camera()){
            camera->stop();session->setCamera(nullptr);camera->deleteLater();
        }
        preview->hide();preview->clear();toggle->setText("Camera");
        *latch={};
    };
    connect(qApp,&QGuiApplication::applicationStateChanged,preview,[=](Qt::ApplicationState state){
        if(state!=Qt::ApplicationActive && session->camera()){
            preview->setProperty("resumeCamera",true);stop();
        }else if(state==Qt::ApplicationActive&&preview->property("resumeCamera").toBool()){
            preview->setProperty("resumeCamera",false);
            auto *resume=new QTimer(toggle);resume->setInterval(100);
            connect(resume,&QTimer::timeout,toggle,[=]{
                if(waiting)return;
                resume->stop();resume->deleteLater();
                if(toggle->isVisible()&&!session->camera())toggle->click();
            });resume->start();
        }
    });
    connect(toggle,&QPushButton::clicked,preview,[=]{
        if(waiting)return;
        if(session->camera()){stop();return;}
#if QT_CONFIG(permissions)
        QCameraPermission permission;
        auto status=qApp->checkPermission(permission);
        if(status==Qt::PermissionStatus::Undetermined){
            qApp->requestPermission(permission,preview,[=](const QPermission &result){
                if(result.status()==Qt::PermissionStatus::Granted)toggle->click();
                else notice("Camera access denied. Enter or scan the code manually.");
            });
            return;
        }
        if(status==Qt::PermissionStatus::Denied){notice("Allow camera access in system settings.");return;}
#endif
        const auto devices=QMediaDevices::videoInputs();
        if(devices.isEmpty()){notice("No camera found. Enter a code or use a USB scanner.");return;}
        QCameraDevice device=devices.first();
        for(const auto &d:devices)if(d.position()==QCameraDevice::BackFace){device=d;break;}
        auto *camera=new QCamera(device,session);
        connect(camera,&QCamera::errorOccurred,preview,[=](QCamera::Error,QString error){
            stop();notice(error);
        });
        session->setCamera(camera);
        *paused=false;
        input->clearFocus();toggle->setFocus(Qt::OtherFocusReason);
        QGuiApplication::inputMethod()->hide();
        preview->show();toggle->setText("Stop camera");camera->start();
    });
    auto *reader=new QFutureWatcher<QString>(preview);
    connect(reader,&QFutureWatcher<QString>::finished,preview,[=]{
        if(!session->camera()||!preview->isVisible()||reader->property("device").value<QPointer<QCamera>>()!=session->camera())return;
        if(waiting||*paused||input->property("reviewing").toBool())return;
        auto code=reader->result().trimmed();
        if(code.size()>input->maxLength()||!latch->accept(code))return;
        pulse->start();scanFeedback();
        input->clearFocus();QGuiApplication::inputMethod()->hide();
        input->setText(code);
        if(scanned)scanned(code);
        else notice("Code scanned. Review before continuing.");
    });
    connect(sink,&QVideoSink::videoFrameChanged,preview,[=](const QVideoFrame &frame){
        if(!session->camera()||!preview->isVisible())return;
        auto image=frame.toImage();
        if(image.isNull())return;
        if(!waiting && !*paused && !input->property("reviewing").toBool() && !reader->property("reading").toBool()){
            reader->setProperty("reading",true);
            reader->setProperty("device",QVariant::fromValue(QPointer<QCamera>(session->camera())));
            reader->setFuture(QtConcurrent::run([image]{
                return decodeCode(image.width()>1280?image.scaledToWidth(1280):image);
            }));
        }
        auto view=QPixmap::fromImage(image.scaled(preview->size(),Qt::KeepAspectRatio));
        QPainter ink(&view);
        const bool hit=pulse->isValid()&&pulse->elapsed()<190;
        auto rect=view.rect().adjusted(5,5,-5,-5);
        ink.setPen(QPen(hit?QColor("#38ed93"):QColor("#ffe137"),hit?4:2));
        ink.drawRoundedRect(rect,8,8);
        if(hit)ink.fillRect(rect,QColor(35,225,121,55));
        else {
            int y=rect.top()+int((QDateTime::currentMSecsSinceEpoch()%1300)*rect.height()/1300);
            ink.drawLine(rect.left()+8,y,rect.right()-8,y);
        }
        ink.end();preview->setPixmap(view);
    },Qt::QueuedConnection);
    connect(reader,&QFutureWatcher<QString>::finished,reader,[=]{reader->setProperty("reading",false);});
}
