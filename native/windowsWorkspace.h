#pragma once
#include <QtWidgets>
#include <functional>

namespace WindowsWorkspace {
// Both windows keep the process-wide OGD guard. Only the test executable
// supplies a loopback origin and an ephemeral browser profile.
QWidget *create(const QUrl &origin, const QString &profile,
                std::function<void()> license, std::function<void()> updates);
bool runtimeAvailable();
}
