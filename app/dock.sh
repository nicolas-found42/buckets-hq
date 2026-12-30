#!/bin/zsh
# Puts Buckets HQ in the Dock, once. Drag it out to remove it.
APP="/Applications/Buckets HQ.app"
defaults read com.apple.dock persistent-apps | grep -q "Buckets%20HQ.app" && { echo "Already in the Dock"; exit 0; }
defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>file://${APP// /%20}/</string><key>_CFURLStringType</key><integer>15</integer></dict></dict><key>tile-type</key><string>file-tile</string></dict>"
killall Dock && echo "Added to the Dock"
