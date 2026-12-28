#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include <iostream>
#include "windowsWorkspace.h"

// A disposable, loopback-only executable. Read one JSON request at a time
// from the test parent's stdin. No listening socket or browser debug port.
int main(int argc, char **argv) {
    QApplication app(argc, argv);
    if (app.arguments().size() != 3 || !WindowsWorkspace::runtimeAvailable()) return 1;
    bool valid = false;
    const auto port = app.arguments().at(1).toUShort(&valid);
    if (!valid || !port) return 2;
    const auto url = QUrl("http://127.0.0.1:" + QString::number(port));
    std::unique_ptr<QWidget> host(WindowsWorkspace::create(url, app.arguments().at(2), {}, {}));
    host->resize(1250, 800);
    host->show();

    auto pipe = GetStdHandle(STD_INPUT_HANDLE);
    QTimer poll;
    bool busy = false;
    auto answer = [&busy](HRESULT result, LPCWSTR json) -> HRESULT {
        auto value = QJsonDocument::fromJson(QString::fromWCharArray(json).toUtf8());
        if (FAILED(result) || value.isNull())
            value = QJsonDocument(QJsonObject{{"failure",QString::number(unsigned(result),16)}});
        std::cout << value.toJson(QJsonDocument::Compact).constData() << std::endl;
        busy = false;
        return S_OK;
    };
    QObject::connect(&poll, &QTimer::timeout, &app, [&]{
        if (busy) return;
        DWORD bytes = 0;
        if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &bytes, nullptr)) { app.quit(); return; }
        if (!bytes) return;
        auto *view = reinterpret_cast<ICoreWebView2 *>(host->property("testView").value<quintptr>());
        if (!view) return;
        std::string line;
        if (!std::getline(std::cin, line)) { app.quit(); return; }
        const auto request = QJsonDocument::fromJson(QByteArray::fromStdString(line)).object();
        auto method = request["method"].toString();
        const QStringList allowed{"Runtime.evaluate", "Page.captureScreenshot", "Network.getCookies",
                                  "Input.dispatchMouseEvent",
                                  "Emulation.setFocusEmulationEnabled", "Emulation.setDeviceMetricsOverride", "Page.navigate", "Page.reload"};
        if (!allowed.contains(method)) { app.exit(3); return; }
        auto args = QString::fromUtf8(QJsonDocument(request["params"].toObject()).toJson(QJsonDocument::Compact));
        busy = true;
        auto callback = Microsoft::WRL::Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(answer);
        HRESULT result = view->CallDevToolsProtocolMethod(method.toStdWString().c_str(),
            args.toStdWString().c_str(), callback.Get());
        if (FAILED(result)) answer(result, L"{}");
    });
    poll.start(20);
    return app.exec();
}
