cask "m3-code" do
  version "0.1.102"
  sha256 "5ea00674228f72ff15595900dcaf8819cc98be936508704f78b06f06063a1ce0"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
