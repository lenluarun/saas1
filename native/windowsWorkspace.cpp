#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include "windowsWorkspace.h"

namespace WindowsWorkspace {
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

bool runtimeAvailable() {
    LPWSTR version = nullptr;
    const auto result = GetAvailableCoreWebView2BrowserVersionString(nullptr, &version);
    const bool ready = SUCCEEDED(result) && version && *version;
    CoTaskMemFree(version);
    return ready;
}

static QUrl takeUrl(LPWSTR uri) {
    const QString text = QString::fromWCharArray(uri);
    CoTaskMemFree(uri);
    return QUrl(text, QUrl::StrictMode);
}

class Window final : public QWidget {
    const QUrl origin;
    const QString profile;
    const std::function<void()> license, updates;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> view;
    QLabel *status;
    QPushButton *retry;
    QLabel *install;
    HWND handle;
    enum Command : UINT { Back = 0x100, Home = 0x110, Refresh = 0x120,
                          License = 0x130, Updates = 0x140, Owner = 0x150 };

    bool trusted(const QUrl &url) const {
        return url.isValid() && url.scheme() == origin.scheme() &&
               url.host() == origin.host() && url.port(-1) == origin.port(-1) &&
               url.userInfo().isEmpty();
    }
    void external(const QUrl &url) {
        if (!url.isValid() || !url.userInfo().isEmpty()) return;
        if (url.scheme() == "https" && !url.host().isEmpty()) {
            QDesktopServices::openUrl(url);
        } else if (url.scheme() == "mailto" || url.scheme() == "tel" ||
                   (url.scheme() == "upi" && url.host() == "pay")) {
            // Defer modal UI until the WebView2 callback has returned.
            QTimer::singleShot(0, this, [this, url] {
                if (QMessageBox::question(this, "Open another app",
                    "Open this " + url.scheme() + " link in its Windows app?",
                    QMessageBox::Yes | QMessageBox::No, QMessageBox::No) == QMessageBox::Yes)
                    QDesktopServices::openUrl(url);
            });
        }
    }
    void styleWorkspace() {
        // Apply bundled CSS only to the trusted top-level document. No page
        // content is read back, and the embedded page has no native bridge.
        QFile sheet(":/windows-scrollbars.css");
        if (!sheet.open(QIODevice::ReadOnly)) return;
        const auto values = QJsonDocument(QJsonArray{origin.toString(),
            QString::fromUtf8(sheet.readAll())}).toJson(QJsonDocument::Compact);
        const auto script = QString::fromUtf8(R"JS(
            (([origin, css]) => {
                if (location.origin !== origin || window !== top) return;
                const style = new CSSStyleSheet();
                style.replaceSync(css);
                document.adoptedStyleSheets.push(style);
            })(%1)
        )JS").arg(QString::fromUtf8(values)).toStdWString();
        view->ExecuteScript(script.c_str(), nullptr);
    }
    void fit() {
        if (!controller) return;
        RECT bounds{};
        GetClientRect(handle, &bounds);
        controller->put_Bounds(bounds);
        controller->NotifyParentWindowPositionChanged();
    }
    void resizeEvent(QResizeEvent *) override { fit(); }
    void moveEvent(QMoveEvent *) override { fit(); }
    bool nativeEvent(const QByteArray &type, void *message, qintptr *result) override {
        auto *event = static_cast<MSG *>(message);
        if (event->message == WM_SYSCOMMAND) {
            switch (event->wParam & 0xfff0) {
            case Back: if (view) view->GoBack(); break;
            case Home: home(); break;
            case Owner: home("/owner"); break;
            case Refresh: if (view) view->Reload(); break;
            case License: if (license) license(); break;
            case Updates: if (updates) updates(); break;
            default: return QWidget::nativeEvent(type, message, result);
            }
            *result = 0;
            return true;
        }
        return QWidget::nativeEvent(type, message, result);
    }
    void failed() {
        qWarning("Windows staff view failed to open.");
        if (controller) controller->put_IsVisible(FALSE);
        status->setText("Could not open Lenlu BM. Check your connection and try again.");
        install->setVisible(!runtimeAvailable());
        retry->show();
    }
    void home(const QString &path = "/staff") {
        if (!view) return;
        const auto url = origin.resolved(QUrl(path)).toString().toStdWString();
        if (FAILED(view->Navigate(url.c_str()))) failed();
    }
    bool configure() {
        if (FAILED(controller->get_CoreWebView2(&view))) return false;
        ComPtr<ICoreWebView2Settings> settings;
        if (FAILED(view->get_Settings(&settings))) return false;
        settings->put_AreHostObjectsAllowed(FALSE);
        settings->put_IsWebMessageEnabled(FALSE);
#ifdef BM_BROWSER_TEST
        settings->put_AreDevToolsEnabled(TRUE);
        setProperty("testView", QVariant::fromValue(reinterpret_cast<quintptr>(view.Get())));
#else
        settings->put_AreDevToolsEnabled(FALSE);
#endif
        // Never expose an external authentication form inside the trusted window.
        // WebView2 keeps the website's cookies, downloads and permissions in its own profile.
        QPointer<Window> self(this);
        EventRegistrationToken token{};
        auto navigating = Callback<ICoreWebView2NavigationStartingEventHandler>(
            [self](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) -> HRESULT {
                LPWSTR uri = nullptr;
                args->get_Uri(&uri);
                const auto url = takeUrl(uri);
                if (!self || !self->trusted(url)) {
                    args->put_Cancel(TRUE);
                    BOOL user = FALSE, redirect = TRUE;
                    args->get_IsUserInitiated(&user);
                    args->get_IsRedirected(&redirect);
                    if (self && user && !redirect) self->external(url);
                }
                return S_OK;
            });
        auto popup = Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [self](ICoreWebView2 *sender, ICoreWebView2NewWindowRequestedEventArgs *args) -> HRESULT {
                args->put_Handled(TRUE);
                BOOL user = FALSE;
                args->get_IsUserInitiated(&user);
                if (!self || !user) return S_OK;
                LPWSTR uri = nullptr;
                args->get_Uri(&uri);
                const auto url = takeUrl(uri);
                if (self->trusted(url)) sender->Navigate(url.toString().toStdWString().c_str());
                else self->external(url);
                return S_OK;
            });
        auto complete = Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [self](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *args) -> HRESULT {
                if (!self) return S_OK;
                BOOL ok = FALSE;
                args->get_IsSuccess(&ok);
                COREWEBVIEW2_WEB_ERROR_STATUS error{};
                args->get_WebErrorStatus(&error);
                if (ok) {
                    self->styleWorkspace();
                    self->status->clear();
                    self->retry->hide();
                    self->install->hide();
                    self->fit();
                    self->controller->put_IsVisible(TRUE);
                    self->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                } else if (error != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) {
                    self->failed();
                }
                return S_OK;
            });
        return SUCCEEDED(view->add_NavigationStarting(navigating.Get(), &token)) &&
               SUCCEEDED(view->add_NewWindowRequested(popup.Get(), &token)) &&
               SUCCEEDED(view->add_NavigationCompleted(complete.Get(), &token));
    }
    void closeView() {
#ifdef BM_BROWSER_TEST
        setProperty("testView", QVariant());
#endif
        if (controller) controller->Close();
        view.Reset();
        controller.Reset();
    }
    void start() {
        retry->hide();
        install->hide();
        status->setText("Opening Lenlu BM…");
        closeView();
        if (!runtimeAvailable() || !QDir().mkpath(profile)) { failed(); return; }
        QPointer<Window> self(this);
        auto started = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [self](HRESULT result, ICoreWebView2Controller *instance) -> HRESULT {
                if (!self) return S_OK;
                if (FAILED(result) || !instance) { self->failed(); return S_OK; }
                self->controller = instance;
                self->controller->put_IsVisible(FALSE);
                if (!self->configure()) { self->failed(); return S_OK; }
                self->fit();
                self->home();
                return S_OK;
            });
        auto ready = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [self, started](HRESULT result, ICoreWebView2Environment *env) -> HRESULT {
                if (self && (FAILED(result) || !env ||
                    FAILED(env->CreateCoreWebView2Controller(self->handle, started.Get()))))
                    self->failed();
                return S_OK;
            });
        if (FAILED(CreateCoreWebView2EnvironmentWithOptions(nullptr,
                QDir::toNativeSeparators(profile).toStdWString().c_str(), nullptr, ready.Get())))
            failed();
    }
public:
    Window(const QUrl &site, QString folder, std::function<void()> link,
           std::function<void()> check)
        : origin(site), profile(std::move(folder)), license(std::move(link)), updates(std::move(check)) {
        setWindowTitle("Lenlu BM");
        auto *layout = new QVBoxLayout(this);
        layout->setAlignment(Qt::AlignCenter);
        status = new QLabel;
        status->setWordWrap(true);
        layout->addWidget(status);
        install = new QLabel("<a href='https://developer.microsoft.com/microsoft-edge/webview2/'>"
                             "Install Microsoft Edge WebView2 Runtime</a>");
        install->setOpenExternalLinks(true);
        layout->addWidget(install);
        retry = new QPushButton("Try again");
        connect(retry, &QPushButton::clicked, this, &Window::start);
        layout->addWidget(retry);
        handle = reinterpret_cast<HWND>(winId());
        auto menu = GetSystemMenu(handle, FALSE);
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, Back, L"Back");
        AppendMenuW(menu, MF_STRING, Home, L"Staff workspace");
        AppendMenuW(menu, MF_STRING, Owner, L"Platform owner");
        AppendMenuW(menu, MF_STRING, Refresh, L"Reload");
        if (license) AppendMenuW(menu, MF_STRING, License, L"Desktop license");
        if (updates) AppendMenuW(menu, MF_STRING, Updates, L"Check for updates");
        start();
    }
    ~Window() override { closeView(); }
};

QWidget *create(const QUrl &origin, const QString &profile,
                std::function<void()> license, std::function<void()> updates) {
    return new Window(origin, profile, std::move(license), std::move(updates));
}
}
