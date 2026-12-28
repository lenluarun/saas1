#pragma once
#ifdef Q_OS_WIN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winspool.h>

// Only queues explicitly installed on this Windows account are selectable.
// RAW preserves the ESC/POS control bytes produced by the receipt endpoint.
inline QStringList thermalQueues(){
    DWORD size=0,count=0;
    const DWORD flags=PRINTER_ENUM_LOCAL|PRINTER_ENUM_CONNECTIONS;
    EnumPrintersW(flags,nullptr,4,nullptr,0,&size,&count);
    if(!size)return {};
    QByteArray buffer(size,Qt::Uninitialized);
    auto *raw=reinterpret_cast<BYTE*>(buffer.data());
    if(!EnumPrintersW(flags,nullptr,4,raw,size,&size,&count))return {};
    auto *printers=reinterpret_cast<PRINTER_INFO_4W*>(raw);
    QStringList result;
    for(DWORD i=0;i<count;i++)if(printers[i].pPrinterName)
        result.append(QString::fromWCharArray(printers[i].pPrinterName));
    return result;
}
inline bool spoolReceipt(QString queue,const QByteArray &data){
    HANDLE printer=nullptr;
    auto name=queue.toStdWString();
    if(!OpenPrinterW(name.data(),&printer,nullptr))return false;
    wchar_t job[]=L"Lenlu BM receipt",format[]=L"RAW";
    DOC_INFO_1W doc{job,nullptr,format};
    bool ok=false;
    if(StartDocPrinterW(printer,1,reinterpret_cast<BYTE*>(&doc))){
        if(StartPagePrinter(printer)){
            DWORD written=0;
            ok=WritePrinter(printer,const_cast<char*>(data.constData()),DWORD(data.size()),&written)
                && written==DWORD(data.size()) && EndPagePrinter(printer) && EndDocPrinter(printer);
        }
        if(!ok)AbortPrinter(printer);
    }
    ClosePrinter(printer);
    return ok;
}
#endif
