cask "m3-code" do
  version "0.1.47"
  sha256 "d800177ded034547915630d56493f326c7b7d2bda359b23cf9014e982d16ae56"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
