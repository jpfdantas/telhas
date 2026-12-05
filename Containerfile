FROM registry.fedoraproject.org/fedora:45

RUN dnf -y update \
    && dnf -y install --setopt=install_weak_deps=False \
        dbus-daemon \
        gettext \
        gjs \
        glib2 \
        gnome-shell \
        gtk4 \
        libadwaita \
        make \
        nodejs \
        npm \
        unzip \
        zip \
    && dnf clean all

WORKDIR /workspace
