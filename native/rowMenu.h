#include <functional>
// Right click and the keyboard/touch equivalents operate on the same actions.
// A row never retains a detached menu after a refresh or a change of account.
class WorkspaceRow final:public QFrame {
public:
    std::function<void()> preview;
    WorkspaceRow(){
        setFocusPolicy(Qt::StrongFocus);
        setContextMenuPolicy(Qt::ActionsContextMenu);
        grabGesture(Qt::TapAndHoldGesture);
    }
    void options(){
        if(!isVisible()||!isEnabled()||actions().isEmpty())return;
        auto *menu=new QMenu(this);menu->setAttribute(Qt::WA_DeleteOnClose);menu->addActions(actions());
        menu->popup(mapToGlobal(rect().center()));
    }
protected:
    bool event(QEvent *event)override{
        if(preview&&(event->type()==QEvent::FocusIn||event->type()==QEvent::MouseButtonPress))
            preview();
        if(event->type()==QEvent::Gesture){
            auto *g=static_cast<QGestureEvent*>(event);
            if(auto *hold=g->gesture(Qt::TapAndHoldGesture)){
                if(hold->state()==Qt::GestureFinished)options();
                g->accept(hold);return true;
            }
        }
        if(event->type()==QEvent::KeyPress){
            auto *k=static_cast<QKeyEvent*>(event);
            if(k->key()==Qt::Key_Menu||(k->key()==Qt::Key_F10&&k->modifiers()==Qt::ShiftModifier)){
                options();return true;
            }
        }
        return QFrame::event(event);
    }
};
