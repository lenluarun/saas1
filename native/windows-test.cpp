#include "windowsWorkspace.h"

int main(int argc, char **argv) {
    QApplication app(argc, argv);
    qInstallMessageHandler([](QtMsgType, const QMessageLogContext &, const QString &message) {
        QTextStream(stderr) << message << Qt::endl;
    });
    if (app.arguments().size() != 3 || !WindowsWorkspace::runtimeAvailable()) return 1;
    bool valid = false;
    const auto port = app.arguments().at(1).toUShort(&valid);
    if (!valid || !port) return 2;
    const auto url = QUrl("http://127.0.0.1:" + QString::number(port));
    std::unique_ptr<QWidget> host(WindowsWorkspace::create(url, app.arguments().at(2), {}, {}));
    host->resize(1100, 740);
    host->show();
    return app.exec();
}
