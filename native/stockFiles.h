#pragma once
#include <QtCore>
namespace StockFiles {
QJsonArray parse(const QByteArray &bytes, QString format, QString &error);
QByteArray encode(const QJsonArray &products, QString format);
QByteArray archive(const QMap<QString,QByteArray> &files);
bool validCode(const QString &value, const QString &type);
}
