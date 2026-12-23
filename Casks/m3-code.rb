cask "m3-code" do
  version "0.1.42"
  sha256 "7ba2b40f3aa8a841e90b5a5e45ce262472ece63b294a93a22a474cde6df47f33"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
