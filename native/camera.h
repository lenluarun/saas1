// The capture session belongs to this page. Leaving it releases the camera.
static QString decodeCode(const QImage &frame){
    if(frame.isNull())return {};
    auto gray=frame.convertToFormat(QImage::Format_Grayscale8);
    ZXing::ImageView view(gray.constBits(),gray.width(),gray.height(),
                          ZXing::ImageFormat::Lum,int(gray.bytesPerLine()));
    const auto result=ZXing::ReadBarcode(view);
    return result.isValid()?QString::fromStdString(result.text()):QString();
}
void cameraButton(QBoxLayout *box,QLineEdit *input){
    auto *preview=new QLabel;
    preview->setFixedHeight(180);
    preview->setSizePolicy(QSizePolicy::Ignored,QSizePolicy::Fixed);
    preview->setAlignment(Qt::AlignCenter);
    preview->hide();box->addWidget(preview);
    auto *toggle=button(box,"Camera / code",[]{});toggle->setIcon(glyph("scanner"));
    auto *session=new QMediaCaptureSession(preview);
    auto *sink=new QVideoSink(session);
    session->setVideoSink(sink);
    auto stop=[=]{
        if(auto *camera=session->camera()){
            camera->stop();session->setCamera(nullptr);camera->deleteLater();
        }
        preview->hide();preview->clear();toggle->setText("Camera / code");
    };
    connect(qApp,&QGuiApplication::applicationStateChanged,preview,[=](Qt::ApplicationState state){
        if(state!=Qt::ApplicationActive && session->camera())stop();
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
        preview->show();toggle->setText("Stop camera");camera->start();
    });
    QElapsedTimer throttle;throttle.start();
    connect(sink,&QVideoSink::videoFrameChanged,preview,[=](const QVideoFrame &frame)mutable{
        if(!session->camera()||!preview->isVisible()||throttle.elapsed()<120)return;
        throttle.restart();
        auto image=frame.toImage();
        if(image.isNull())return;
        preview->setPixmap(QPixmap::fromImage(image.scaled(preview->size(),Qt::KeepAspectRatio)));
        auto code=decodeCode(image);
        if(code.isEmpty()||code.size()>input->maxLength())return;
        stop();input->setText(code);input->setFocus();notice("Code scanned. Review before continuing.");
    },Qt::QueuedConnection);
}
